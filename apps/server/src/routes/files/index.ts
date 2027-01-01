import { Readable } from 'node:stream';
import { fileRoutes } from '@arrhub/contracts';
import type {
  FileLinks,
  FileMagnet,
  GamePlatform,
  MediaFile,
  MediaFileId,
  ReleaseId,
  TitleId,
} from '@arrhub/contracts';
import { shareableMagnet } from '@arrhub/indexers';
import {
  archiveNames,
  cleanFileName,
  contentDisposition,
  createArchive,
  mediaType,
  NotServableError,
  openLibraryFile,
  ProbeFailedError,
  ProbeMissingError,
  probeFile,
  respondWithFile,
} from '@arrhub/media-files';
import type { ProbeOptions } from '@arrhub/media-files';
import { gameFolderOfFiles, platformInfo, platformOfFile } from '@arrhub/media-games';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail, sendProblem } from '../../app/problem.js';
import { mayDownload } from '../../auth/auth.js';
import { isFromFamilyEntrance } from '../../auth/entrance.js';
import { albumTarget, gameTarget, LinkSigner } from './links.js';
import type { LinkOwner } from './links.js';
import { registerCopies } from './transcode/index.js';
import type { CopiesOptions } from './transcode/index.js';

// Long enough to watch a long film. Each seek is a new request, so it checks the link again.
export const linkLifetimeMs = 6 * 60 * 60_000;

// So that a phone saves it rather than plays it. Android installs an APK only by its own type.
const savedType = (path: string) =>
  /\.apk$/i.test(path) ? 'application/vnd.android.package-archive' : 'application/octet-stream';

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
      const { fileId, titleId, platform } = request.params as {
        fileId?: string;
        titleId?: string;
        platform?: string;
      };
      const ofTitle = (id: string) =>
        platform === undefined ? albumTarget(id) : gameTarget(id, platform);
      const target = fileId ?? (titleId === undefined ? undefined : ofTitle(titleId));
      const { signature } = request.query as { signature?: unknown };
      if (target === undefined || typeof signature !== 'string') return false;
      const owner = signer.verify(target, signature);
      if (owner === undefined) return false;
      // The admin's links are for home only, like the admin's rights.
      if (owner === 'admin') return !outside;
      const member = auth.memberOf(owner);
      if (!member) return false;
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
        download ? savedType(opened.path) : mediaType(opened.path),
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

    /** An album's files, by path, and what its ZIP is called. */
    const albumOf = (titleId: TitleId) => {
      const title = database.titles.get(titleId);
      if (title?.mediaType !== 'music') return fail(404, 'No such album');
      const files = database.files
        .listByTitle(titleId)
        .sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
      if (files.length === 0) return fail(404, 'Nothing of this album is downloaded');
      const artist = database.musicAlbums.get(titleId)?.artistCredit;
      const year = title.year === undefined ? '' : ` (${String(title.year)})`;
      return {
        files,
        name: cleanFileName(`${artist === undefined ? '' : `${artist} - `}${title.title}${year}`),
      };
    };

    /** Opens and closes each file, so one that is missing is found before anything is sent. */
    const checkFiles = async (files: readonly MediaFile[]) => {
      const checked: { file: MediaFile; size: number; modified: Date }[] = [];
      for (const file of files) {
        const { opened } = await openFile(file.id);
        await opened.handle.close();
        checked.push({ file, size: opened.size, modified: opened.modified });
      }
      return checked;
    };

    route(fileRoutes.createAlbumDownload).handle(async ({ params }, request) => {
      const { files, name } = albumOf(params.titleId);
      const checked = await checkFiles(files);
      const { signature, expiresAt } = signer.sign(
        albumTarget(params.titleId),
        ownerOf(request),
        linkLifetimeMs,
      );
      return {
        fileName: `${name}.zip`,
        sizeBytes: checked.reduce((total, { size }) => total + size, 0),
        downloadUrl: `/api/files/albums/${params.titleId}/download?signature=${encodeURIComponent(signature)}`,
        expiresAt,
      };
    });

    /** Sends the files as one ZIP, made as it is read. */
    const sendArchive = async (
      { files, name }: { files: readonly MediaFile[]; name: string },
      request: FastifyRequest,
      reply: FastifyReply,
    ) => {
      const checked = await checkFiles(files);
      const names = archiveNames(
        name,
        checked.map(({ file }) => file.path),
      );
      const { size, body } = createArchive(
        checked.map(({ file, ...facts }, index) => ({
          ...facts,
          name: names[index] ?? fileNameOf(file),
          open: async () => {
            const { opened } = await openFile(file.id);
            return opened.handle.createReadStream({ autoClose: true });
          },
        })),
      );
      reply.headers({
        'content-type': 'application/zip',
        'content-length': String(size),
        'content-disposition': contentDisposition(`${name}.zip`),
        'accept-ranges': 'none',
        'cache-control': 'private',
        'x-content-type-options': 'nosniff',
      });
      if (request.method !== 'HEAD') return reply.send(body);
      body.destroy();
      return reply.send(Readable.from([]));
    };

    route(fileRoutes.downloadAlbum).handle(({ params }, request, reply) =>
      sendArchive(albumOf(params.titleId), request, reply),
    );

    /** A game's files for one platform, by path, and what their ZIP is called. */
    const gameOf = (titleId: TitleId, platform: GamePlatform) => {
      const title = database.titles.get(titleId);
      if (title?.mediaType !== 'game') return fail(404, 'No such game');
      const files = database.files
        .listByTitle(titleId)
        .filter(({ path, releaseId }) => {
          const release = releaseId === undefined ? undefined : database.releases.get(releaseId);
          return platformOfFile(path, release?.parsed.platform) === platform;
        })
        .sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
      if (files.length === 0) {
        return fail(404, `Nothing of this game is downloaded for ${platformInfo(platform).name}`);
      }
      // Named by its folder: the library doesn't store IGDB's name for it.
      const folder = gameFolderOfFiles(files.map(({ path }) => path)) ?? 'Game';
      return { files, name: cleanFileName(`${folder} - ${platformInfo(platform).name}`) };
    };

    route(fileRoutes.createGameDownload).handle(async ({ params }, request) => {
      const { titleId, platform } = params;
      const { files, name } = gameOf(titleId, platform);
      const checked = await checkFiles(files);
      const owner = ownerOf(request);
      const fileCount = checked.length;
      const sizeBytes = checked.reduce((total, { size }) => total + size, 0);
      const [only] = files;
      // One file is saved as it is, so a dropped download can carry on.
      if (fileCount === 1 && only) {
        const { fileName, downloadUrl, expiresAt } = linksTo(only, owner);
        return { fileName, sizeBytes, downloadUrl, expiresAt, fileCount };
      }
      const { signature, expiresAt } = signer.sign(
        gameTarget(titleId, platform),
        owner,
        linkLifetimeMs,
      );
      return {
        fileName: `${name}.zip`,
        sizeBytes,
        downloadUrl: `/api/files/games/${titleId}/${platform}/download?signature=${encodeURIComponent(signature)}`,
        expiresAt,
        fileCount,
      };
    });

    route(fileRoutes.downloadGame).handle(({ params }, request, reply) =>
      sendArchive(gameOf(params.titleId, params.platform), request, reply),
    );

    route(fileRoutes.listMagnets).handle(({ params: { titleId } }) => {
      if (!database.titles.get(titleId)) return fail(404, 'No such title');
      const files = new Map<ReleaseId, MediaFileId[]>();
      for (const { id, releaseId } of database.files.listByTitle(titleId)) {
        if (releaseId) files.set(releaseId, [...(files.get(releaseId) ?? []), id]);
      }
      const grabs = database.grabs.list({ titleId });
      const magnets: FileMagnet[] = [];
      for (const [releaseId, fileIds] of files) {
        const release = database.releases.get(releaseId);
        if (!release) continue;
        // The newest that got as far as the download client.
        const grab = grabs.find((one) => one.releaseId === release.id && one.infoHash);
        const magnetUri = shareableMagnet({
          name: release.releaseName,
          magnetUri: grab?.magnetUri,
          // The client's own hash comes last: for a hybrid torrent it isn't one a link can use.
          infoHash: release.infoHash ?? grab?.infoHash,
        });
        if (magnetUri === undefined) continue;
        magnets.push({
          releaseName: release.releaseName,
          magnetUri,
          fileIds,
        });
      }
      return { magnets };
    });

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
