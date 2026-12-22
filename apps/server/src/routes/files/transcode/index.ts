import { join } from 'node:path';
import { Readable } from 'node:stream';
import { copyRoutes, CopySettingsSchema } from '@arrhub/contracts';
import type {
  Copy,
  CopyHeight,
  CopySettings,
  MediaFile,
  MediaFileId,
  MediaInfo,
} from '@arrhub/contracts';
import {
  contentDisposition,
  CopyRefusedError,
  CopyService,
  NotServableError,
  openLibraryFile,
  ProbeFailedError,
  ProbeMissingError,
  probeFile,
  respondWithFile,
} from '@arrhub/media-files';
import type { CopyState, FfmpegRunner, LibraryFile, ProbeOptions } from '@arrhub/media-files';
import type { FastifyRequest } from 'fastify';
import type { FeatureContext } from '../../../app/feature.js';
import { fail, sendProblem } from '../../../app/problem.js';
import { mayDownload } from '../../../auth/auth.js';

export interface CopiesOptions {
  /** ffmpeg is ARRHUB_FFMPEG, or the one on the PATH. */
  command?: string;
  run?: FfmpegRunner;
  /** How many copies convert at once. Each takes most of a CPU's cores. */
  concurrency?: number;
}

/** What the files feature lends: it owns the library files and the signed links. */
export interface CopiesContext {
  /** Opens a library file the way playing it does, or answers 404. */
  openFile: (fileId: MediaFileId) => Promise<{ file: MediaFile; opened: LibraryFile }>;
  fileNameOf: (file: MediaFile) => string;
  /** A signature for a file's links, which a copy's download link uses too. */
  sign: (fileId: MediaFileId, request: FastifyRequest) => { signature: string; expiresAt: string };
  probe: ProbeOptions;
}

/** Where the copy settings are kept. */
export const copySettingsKey = 'copies';
export const defaultCopySettings: CopySettings = { keepDays: 7, maxCacheGb: 50 };
export const cleanupEveryMs = 60 * 60_000;
const heights: CopyHeight[] = [720, 1080];

/** Smaller copies to save to a phone: queued ffmpeg jobs, cached under the data folder. */
export const registerCopies = (
  { route, database, config, events, jobs, log, app }: FeatureContext,
  { openFile, fileNameOf, sign, probe }: CopiesContext,
  { command = process.env.ARRHUB_FFMPEG ?? 'ffmpeg', run, concurrency = 1 }: CopiesOptions = {},
): CopyService => {
  const readSettings = (): CopySettings => {
    const saved = database.settings.get(copySettingsKey, CopySettingsSchema.partial()) ?? {};
    return {
      keepDays: saved.keepDays ?? defaultCopySettings.keepDays,
      maxCacheGb: saved.maxCacheGb ?? defaultCopySettings.maxCacheGb,
    };
  };

  const dir = join(config.dataDir, 'cache', 'copies');
  const copies = new CopyService({
    dir,
    command,
    ...(run && { run }),
    concurrency,
    keepMs: () => readSettings().keepDays * 86_400_000,
    maxBytes: () => readSettings().maxCacheGb * 1024 ** 3,
    onChange: ({ id, fileId, status, progress }) => {
      events.publish({
        type: 'copy_progress',
        fileId: fileId as MediaFileId,
        copyId: id,
        status,
        progress,
      });
    },
    onError: ({ id, fileId }, error) => {
      log.warn({ err: error, copyId: id, fileId }, 'a copy failed');
    },
  });
  app.addHook('onClose', () => copies.stop());
  jobs.every(cleanupEveryMs, { name: 'copies.cleanup', run: () => copies.cleanup() });

  const toCopy = (copy: CopyState, request: FastifyRequest): Copy => {
    const fileId = copy.fileId as MediaFileId;
    const expiresAt = copies.expiresAt(copy);
    const link =
      copy.status === 'ready'
        ? (() => {
            const { signature, expiresAt: linkExpiresAt } = sign(fileId, request);
            const query = `?signature=${encodeURIComponent(signature)}`;
            return {
              downloadUrl: `/api/files/${fileId}/copies/${copy.id}/download${query}`,
              downloadExpiresAt: linkExpiresAt,
            };
          })()
        : {};
    return {
      id: copy.id,
      fileId,
      ...copy.options,
      status: copy.status,
      progress: copy.progress,
      subtitles: copy.subtitles,
      estimatedSizeBytes: copy.estimatedSizeBytes,
      ...(copy.sizeBytes !== undefined && { sizeBytes: copy.sizeBytes }),
      fileName: copy.fileName,
      ...(copy.error !== undefined && { error: copy.error }),
      createdAt: new Date(copy.createdAt).toISOString(),
      ...(expiresAt !== undefined && { expiresAt: new Date(expiresAt).toISOString() }),
      ...link,
    };
  };

  /** Reads the tracks of a file the library holds. Nothing is converted yet. */
  const inspect = async (fileId: MediaFileId) => {
    const { file, opened } = await openFile(fileId);
    await opened.handle.close();
    let info: MediaInfo;
    try {
      info = await probeFile(opened.path, probe);
    } catch (error) {
      if (error instanceof ProbeMissingError) {
        return fail(503, 'ffprobe is not installed. Install ffmpeg, or set ARRHUB_FFPROBE');
      }
      if (!(error instanceof ProbeFailedError)) throw error;
      log.warn({ fileId, reason: error.message }, 'ffprobe failed');
      return fail(422, 'ffprobe could not read the file');
    }
    return { file, opened, info };
  };

  const copyOf = (fileId: MediaFileId, copyId: string) => {
    const copy = copies.get(copyId);
    return copy?.fileId === fileId ? copy : fail(404, 'No such copy');
  };

  route(copyRoutes.list).handle(async ({ params }, request) => {
    const { opened, info } = await inspect(params.fileId);
    await copies.init();
    return {
      sizeBytes: opened.size,
      estimates: heights.map((height) => ({
        height,
        estimatedSizeBytes: copies.estimate(info, height),
      })),
      copies: copies
        .listFor(params.fileId)
        .filter((copy) => copy.status !== 'cancelled')
        .map((copy) => toCopy(copy, request)),
    };
  });

  route(copyRoutes.start).handle(async ({ params, body }, request) => {
    const { caller } = request;
    if (caller?.kind === 'device' && !mayDownload(caller.member)) {
      fail(403, "Your account can't download");
    }
    const { file, opened, info } = await inspect(params.fileId);
    try {
      const copy = await copies.start(
        {
          fileId: file.id,
          path: opened.path,
          sizeBytes: opened.size,
          modifiedMs: opened.modified.getTime(),
          fileName: fileNameOf(file),
          info,
        },
        body,
      );
      return toCopy(copy, request);
    } catch (error) {
      if (error instanceof CopyRefusedError) return fail(422, error.message);
      throw error;
    }
  });

  route(copyRoutes.get).handle(async ({ params }, request) => {
    await copies.init();
    return toCopy(copyOf(params.fileId, params.copyId), request);
  });

  route(copyRoutes.cancel).handle(async ({ params }) => {
    await copies.init();
    copyOf(params.fileId, params.copyId);
    await copies.cancel(params.copyId);
  });

  route(copyRoutes.download).handle(async ({ params }, request, reply) => {
    await copies.init();
    const copy = copyOf(params.fileId, params.copyId);
    const path = copies.pathOf(copy.id) ?? fail(404, 'The copy is not ready');
    let opened: LibraryFile;
    try {
      opened = await openLibraryFile(path, [dir]);
    } catch (error) {
      if (error instanceof NotServableError) return fail(404, 'The copy is gone');
      throw error;
    }
    const header = (name: string) => {
      const value = request.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    const response = await respondWithFile(
      opened,
      { range: header('range'), ifRange: header('if-range'), headOnly: request.method === 'HEAD' },
      // So that a phone saves it rather than plays it.
      'application/octet-stream',
    );
    reply.headers({ ...response.headers, 'cache-control': 'private' });
    if (response.status === 416) {
      return sendProblem(reply, {
        type: 'about:blank',
        title: 'The range is outside the file',
        status: 416,
      });
    }
    reply.header('content-disposition', contentDisposition(copy.fileName));
    const empty = request.method === 'HEAD' ? Readable.from([]) : undefined;
    return reply.code(response.status).send(response.body ?? empty);
  });

  route(copyRoutes.getSettings).handle(() => readSettings());

  route(copyRoutes.updateSettings).handle(async ({ body }) => {
    const settings = CopySettingsSchema.parse({ ...readSettings(), ...body });
    database.settings.set(copySettingsKey, settings);
    // A shorter keep time or a smaller cache counts at once.
    await copies.cleanup();
    return settings;
  });

  return copies;
};
