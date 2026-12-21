import { readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { LanguageCodeSchema, subtitleRoutes } from '@arrhub/contracts';
import type { MediaFileId, MediaInfo } from '@arrhub/contracts';
import {
  findSidecars,
  NotServableError,
  openLibraryFile,
  OpenSubtitlesClient,
  probeFile,
  SubtitleFinder,
  toVtt,
} from '@arrhub/media-files';
import type { FinderOptions } from '@arrhub/media-files';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { SubtitleSearchRefused, SubtitleService } from './service.js';

/** Files that are due are searched again this often. Each one waits a day or a week itself. */
export const retryEveryMs = 60 * 60_000;
// Bigger than any real subtitle, small enough to read into memory.
const maxSidecarBytes = 5 * 1024 * 1024;

export const noKeyMessage = 'Subtitles need an OpenSubtitles key';
export const noAccountMessage =
  'Downloading subtitles needs an OpenSubtitles username and password';

// The same from src/routes/subtitles and dist/routes/subtitles.
const readVersion = () =>
  z
    .object({ version: z.string().min(1) })
    .parse(JSON.parse(readFileSync(join(import.meta.dirname, '../../../package.json'), 'utf8')))
    .version;

export interface SubtitlesOptions {
  /** For tests: in place of OpenSubtitles. Without it, OpenSubtitles is used when there is a key. */
  client?: FinderOptions['client'];
  /** For tests: in place of the OpenSubtitles hash of the file. */
  hash?: FinderOptions['hash'];
  /** For tests: in place of ffprobe. */
  probe?: (path: string) => Promise<MediaInfo>;
  now?: () => Date;
}

/**
 * English subtitles from OpenSubtitles, for titles whose language preference takes original audio
 * with English subtitles. Off without `secrets.opensubtitles`, and downloads need the account in
 * `opensubtitlesUsername` and `secrets.opensubtitles_password`.
 */
export const createSubtitlesFeature = (options: SubtitlesOptions = {}): Feature =>
  defineFeature(({ route, app, config, database, events, jobs, log }) => {
    const apiKey = config.secrets.opensubtitles;
    const password = config.secrets.opensubtitles_password;
    const username = config.opensubtitlesUsername;
    const hasAccount = username !== undefined && password !== undefined;
    const disabledMessage =
      options.client === undefined && apiKey === undefined
        ? noKeyMessage
        : options.client === undefined && !hasAccount
          ? noAccountMessage
          : undefined;
    if (disabledMessage) log.info(`subtitles are off: ${disabledMessage}`);

    const client =
      options.client ??
      (apiKey !== undefined && hasAccount
        ? new OpenSubtitlesClient({
            apiKey,
            username,
            password,
            userAgent: `ArrHub v${readVersion()}`,
            ...(config.opensubtitlesUrl !== undefined && { apiUrl: config.opensubtitlesUrl }),
          })
        : undefined);
    const probeCommand = process.env.ARRHUB_FFPROBE ?? 'ffprobe';
    const service = new SubtitleService({
      database,
      mediaRoots: () => config.mediaRoots,
      finder:
        client &&
        new SubtitleFinder({ client, ...(options.hash !== undefined && { hash: options.hash }) }),
      probe: options.probe ?? ((path) => probeFile(path, { command: probeCommand })),
      log,
      ...(options.now !== undefined && { now: options.now }),
    });

    // Imports are searched for in the background, one after another.
    const stopping = new AbortController();
    let background: Promise<void> = Promise.resolve();
    const later = (work: () => Promise<void>) => {
      background = background.then(work).catch((error: unknown) => {
        if (!stopping.signal.aborted) log.error({ err: error }, 'a subtitle search failed');
      });
    };
    const unsubscribe = events.subscribe(({ event }) => {
      if (event.type !== 'import_done' || event.result.status !== 'imported') return;
      const paths = event.result.files.map(({ destinationPath }) => destinationPath);
      later(() => service.afterImport(paths, stopping.signal));
    });
    app.addHook('onClose', async () => {
      unsubscribe();
      stopping.abort(new Error('the server is stopping'));
      await background;
    });

    jobs.every(retryEveryMs, {
      name: 'subtitles.retry',
      run: ({ signal }) => service.retryDue(signal),
    });

    const fileOf = (fileId: MediaFileId) => database.files.get(fileId) ?? fail(404, 'No such file');

    route(subtitleRoutes.getTitle).handle(async ({ params }) => {
      const title = database.titles.get(params.titleId) ?? fail(404, 'No such title');
      const files = await Promise.all(
        database.files.listByTitle(title.id).map((file) => service.describe(file, title)),
      );
      return {
        enabled: service.enabled,
        ...(disabledMessage && { message: disabledMessage }),
        files,
      };
    });

    route(subtitleRoutes.getFile).handle(({ params }) => service.describe(fileOf(params.fileId)));

    route(subtitleRoutes.find).handle(async ({ params }) => {
      const file = fileOf(params.fileId);
      if (!service.enabled) return fail(503, disabledMessage ?? noKeyMessage);
      try {
        await service.find(file.id);
      } catch (error) {
        if (error instanceof SubtitleSearchRefused) return fail(422, error.message);
        throw error;
      }
      return service.describe(fileOf(params.fileId));
    });

    route(subtitleRoutes.read).handle(async ({ params }) => {
      const file = fileOf(params.fileId);
      // Only beside a file the library may serve.
      try {
        const opened = await openLibraryFile(file.path, config.mediaRoots);
        await opened.handle.close();
      } catch (error) {
        if (!(error instanceof NotServableError)) throw error;
        return fail(404, error.message);
      }
      const sidecar =
        (await findSidecars(file.path)).find(({ fileName }) => fileName === params.fileName) ??
        fail(404, 'No such subtitle beside the file');
      if (!sidecar.playable) return fail(422, 'The player can only show SRT and WebVTT subtitles');
      if ((await stat(sidecar.path)).size > maxSidecarBytes) {
        return fail(422, 'The subtitle file is too big');
      }
      const language = LanguageCodeSchema.safeParse(sidecar.language);
      return {
        fileName: sidecar.fileName,
        ...(language.success && { language: language.data }),
        vtt: toVtt(await readFile(sidecar.path), extname(sidecar.fileName)),
      };
    });
  });

export default createSubtitlesFeature();
