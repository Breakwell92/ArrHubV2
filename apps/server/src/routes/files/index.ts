import { Readable } from 'node:stream';
import { fileRoutes } from '@arrhub/contracts';
import type { FileLinks, MediaFile, MediaFileId } from '@arrhub/contracts';
import {
  cleanFileName,
  contentDisposition,
  NotServableError,
  openLibraryFile,
  ProbeFailedError,
  ProbeMissingError,
  probeFile,
  respondWithFile,
  videoType,
} from '@arrhub/media-files';
import type { ProbeOptions } from '@arrhub/media-files';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail, sendProblem } from '../../app/problem.js';
import { mayDownload } from '../../auth/auth.js';
import { isFromFamilyEntrance } from '../../auth/entrance.js';
import { LinkSigner } from './links.js';
import type { LinkOwner } from './links.js';
import { registerCopies } from './transcode/index.js';
import type { CopiesOptions } from './transcode/index.js';

// Long enough to watch a long film. Each seek is a new request, so it checks the link again.
export const linkLifetimeMs = 6 * 60 * 60_000;

export interface FilesOptions {
  /** ffprobe is ARRHUB_FFPROBE, or the one on the PATH. */
  probe?: ProbeOptions;
  now?: () => number;
  /** Smaller copies for phones, made with ffmpeg. */
  copies?: CopiesOptions;
}

/** Plays and downloads library files, and says what is in them. Nothing is converted. */
export const createFilesFeature = ({
  probe = { command: process.env.ARRHUB_FFPROBE ?? 'ffprobe' },
  now,
  copies,
}: FilesOptions = {}): Feature =>
  defineFeature((context) => {
    const { route, database, config, auth, log } = context;
    const signer = new LinkSigner(config.adminToken, now);
    // Without an admin token the main port is open, so a link there needs no right signature.
    const open = config.adminToken === undefined;

    auth.setSignedVerifier((request) => {
      const outside = isFromFamilyEntrance(request);
      if (open && !outside) return true;
      const { fileId } = request.params as { fileId?: string };
      const { signature } = request.query as { signature?: unknown };
      if (fileId === undefined || typeof signature !== 'string') return false;
      const owner = signer.verify(fileId, signature);
      if (owner === undefined) return false;
      // The admin's links are for home only, like the admin's rights.
      if (owner === 'admin') return !outside;
      const member = auth.memberOf(owner);
      if (!member || member.role === 'requester') return false;
      return !request.routeOptions.url?.endsWith('/download') || mayDownload(member);
    });

    const ownerOf = ({ caller }: FastifyRequest): LinkOwner =>
      caller?.kind === 'device' ? caller.device.id : 'admin';

    // Stored paths may come from Windows or Linux.
    const fileNameOf = (file: MediaFile) => cleanFileName(file.path.split(/[\\/]/).at(-1) ?? '');

    const linksTo = (file: MediaFile, owner: LinkOwner): FileLinks => {
      const { signature, expiresAt } = signer.sign(file.id, owner, linkLifetimeMs);
      const query = `?signature=${encodeURIComponent(signature)}`;
      return {
        id: file.id,
        episodeIds: file.episodeIds,
        sizeBytes: file.sizeBytes,
        fileName: fileNameOf(file),
        streamUrl: `/api/files/${file.id}/stream${query}`,
        downloadUrl: `/api/files/${file.id}/download${query}`,
        expiresAt,
      };
    };

    /** Only a file the library recorded, and only inside a media folder. */
    const openFile = async (fileId: MediaFileId) => {
      const file = database.files.get(fileId) ?? fail(404, 'No such file');
      try {
        return { file, opened: await openLibraryFile(file.path, config.mediaRoots) };
      } catch (error) {
        if (!(error instanceof NotServableError)) throw error;
        log.warn({ fileId, reason: error.message }, 'a file was not served');
        return fail(404, error.message);
      }
    };

    const serve = async (
      fileId: MediaFileId,
      request: FastifyRequest,
      reply: FastifyReply,
      download: boolean,
    ) => {
      const { file, opened } = await openFile(fileId);
      const header = (name: string) => {
        const value = request.headers[name];
        return Array.isArray(value) ? value[0] : value;
      };
      const response = await respondWithFile(
        opened,
        {
          range: header('range'),
          ifRange: header('if-range'),
          headOnly: request.method === 'HEAD',
        },
        // So that a phone saves it rather than plays it.
        download ? 'application/octet-stream' : videoType(opened.path),
      );
      reply.headers({ ...response.headers, 'cache-control': 'private' });
      if (response.status === 416) {
        return sendProblem(reply, {
          type: 'about:blank',
          title: 'The range is outside the file',
          status: 416,
        });
      }
      if (download) reply.header('content-disposition', contentDisposition(fileNameOf(file)));
      // Fastify answers HEAD with a length of 0 unless the body is a stream, which it then reads.
      const empty = request.method === 'HEAD' ? Readable.from([]) : undefined;
      return reply.code(response.status).send(response.body ?? empty);
    };

    route(fileRoutes.createLinks).handle(({ params }, request) => {
      const file = database.files.get(params.fileId) ?? fail(404, 'No such file');
      return linksTo(file, ownerOf(request));
    });

    route(fileRoutes.createSeasonLinks).handle(({ params }, request) => {
      const season = database.seasons.get(params.seasonId) ?? fail(404, 'No such season');
      // Listed in season and episode order.
      const order = new Map(
        database.episodes
          .listByTitle(season.titleId)
          .filter((episode) => episode.seasonId === season.id)
          .map((episode, index) => [episode.id, index]),
      );
      const first = (file: MediaFile) =>
        Math.min(...file.episodeIds.map((id) => order.get(id) ?? Infinity));
      const files = database.files
        .listByTitle(season.titleId)
        .filter((file) => Number.isFinite(first(file)))
        .sort((a, b) => first(a) - first(b));
      const owner = ownerOf(request);
      return { files: files.map((file) => linksTo(file, owner)) };
    });

    route(fileRoutes.stream).handle(({ params }, request, reply) =>
      serve(params.fileId, request, reply, false),
    );
    route(fileRoutes.download).handle(({ params }, request, reply) =>
      serve(params.fileId, request, reply, true),
    );

    registerCopies(
      context,
      {
        openFile,
        fileNameOf,
        sign: (fileId, request) => signer.sign(fileId, ownerOf(request), linkLifetimeMs),
        probe,
      },
      copies,
    );

    route(fileRoutes.info).handle(async ({ params }) => {
      const { opened } = await openFile(params.fileId);
      await opened.handle.close();
      try {
        return await probeFile(opened.path, probe);
      } catch (error) {
        if (error instanceof ProbeMissingError) {
          return fail(503, 'ffprobe is not installed. Install ffmpeg, or set ARRHUB_FFPROBE');
        }
        if (!(error instanceof ProbeFailedError)) throw error;
        log.warn({ fileId: params.fileId, reason: error.message }, 'ffprobe failed');
        return fail(422, 'ffprobe could not read the file');
      }
    });
  });

export default createFilesFeature();
