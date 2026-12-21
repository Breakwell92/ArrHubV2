// The library scan over HTTP: a fake ffprobe, a fake speech model and a fake search. The files are
// real but empty, in a temporary folder, as if left in Radarr's folder by a read-only import.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IndexerIdSchema } from '@arrhub/contracts';
import type {
  AttentionEntry,
  LanguageCode,
  MediaInfo,
  SearchTarget,
  SystemStatus,
  Title,
} from '@arrhub/contracts';
import type { FileProbe } from '@arrhub/language';
import { ProbeMissingError } from '@arrhub/media-files';
import type { ProbeRunner } from '@arrhub/media-files';
import { afterEach, describe, expect, it } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createAttentionFeature } from '../attention/index.js';
import { recheckRequests, requestRecheck } from '../language/recheck.js';
import { createSystemFeature } from '../system/index.js';
import { createLibraryScanFeature } from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const info = (audio: (string | undefined)[]): MediaInfo => ({
  container: 'mkv',
  durationSeconds: 6000,
  audio: audio.map((language, index) => ({
    index: index + 1,
    codec: 'ac3',
    channels: 6,
    ...(language && { language: language as LanguageCode }),
  })),
  subtitles: [],
});

const tools: ProbeRunner = (command) =>
  command.includes('ffmpeg')
    ? Promise.reject(new ProbeMissingError(`${command} was not found`))
    : Promise.resolve('ffprobe version 7.1');

const start = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-library-scan-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const radarr = join(folder, 'radarr');
  await mkdir(radarr);

  const media = new Map<string, MediaInfo>();
  const probed: string[] = [];
  const probe: FileProbe = (path) => {
    probed.push(path);
    const found = media.get(path);
    return found ? Promise.resolve(found) : Promise.reject(new Error('No such file'));
  };
  const heard: string[] = [];
  const searches: SearchTarget[] = [];
  const sleeps: number[] = [];
  const server = await createTestApp({
    features: {
      attention: createAttentionFeature(),
      'library-scan': createLibraryScanFeature({
        probe,
        sampler: () =>
          Promise.resolve({ bytes: new Uint8Array(1), fileName: 'a.wav', mimeType: 'audio/wav' }),
        speech: {
          identify: (sample) => {
            heard.push(sample.fileName);
            return Promise.resolve('ja' as LanguageCode);
          },
        },
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
        searchAgain: (target) => searches.push(target),
      }),
      system: createSystemFeature({ version: '2.0.0', tools: { run: tools } }),
    },
  });
  cleanups.push(() => server.app.close());
  const { app, database } = server;
  await app.ready();

  let externalId = 0;
  /** A film with one file, in Radarr's folder, with no release: as a read-only import leaves it. */
  const addFilm = async (name: string, audio: (string | undefined)[]) => {
    externalId += 1;
    const title: Title = database.titles.create({
      mediaType: 'film',
      title: name,
      alternativeTitles: [],
      externalIds: { tmdb: String(externalId) },
      monitored: true,
      waitForMatch: false,
      languagePreference: 'english_required',
    });
    const path = join(radarr, `${name}.mkv`);
    await writeFile(path, name);
    media.set(path, info(audio));
    const file = database.files.create({
      titleId: title.id,
      episodeIds: [],
      path,
      sizeBytes: name.length,
    });
    return { title, file, path };
  };

  const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    const body: unknown = response.body === '' ? undefined : response.json();
    return { status: response.statusCode, body };
  };
  const openItems = async () =>
    ((await send('GET', '/api/attention?resolved=false')).body as { items: AttentionEntry[] })
      .items;

  return {
    app,
    database,
    radarr,
    probed,
    heard,
    searches,
    sleeps,
    addFilm,
    send,
    openItems,
  };
};

describe('the library scan', () => {
  it('scans the whole library on request and asks about a wrong file', async () => {
    const server = await start();
    const heat = await server.addFilm('Heat', ['en']);
    const boot = await server.addFilm('Das Boot', ['de']);

    const started = await server.send('POST', '/api/language/library-scan', {});
    expect(started.status).toBe(202);
    expect(started.body).toMatchObject({ running: true, waitingTitles: 0 });
    await server.app.libraryScan.run();

    expect([...server.probed].sort()).toEqual([boot.path, heat.path].sort());
    expect(server.sleeps).toEqual([5_000]);
    expect(await server.openItems()).toEqual([
      expect.objectContaining({
        kind: 'library_mismatch',
        titleId: boot.title.id,
        titleName: 'Das Boot',
        message:
          "A file in the library doesn't meet the language preference. The file has German audio and no subtitles, but English audio is wanted",
        verdict: expect.objectContaining({ audioLanguages: ['de'] }) as unknown,
      }),
    ]);
    expect(server.database.files.listByTitle(heat.title.id)[0]?.verdict).toMatchObject({
      audioLanguages: ['en'],
      decidingStage: 'downloaded_file_check',
    });
  });

  it('shows its progress in the system status', async () => {
    const server = await start();
    const before = (await server.send('GET', '/api/system/status')).body as SystemStatus;
    expect(before.libraryScan).toEqual({ running: false, waitingTitles: 0 });

    await server.addFilm('Heat', ['en']);
    await server.send('POST', '/api/language/library-scan', {});
    await server.app.libraryScan.run();
    const after = (await server.send('GET', '/api/system/status')).body as SystemStatus;
    expect(after.libraryScan).toEqual({
      running: false,
      waitingTitles: 0,
      lastFinishedAt: expect.any(String) as unknown,
    });
  });

  it('scans one title on request, as a re-check, and refuses an unknown title', async () => {
    const server = await start();
    const boot = await server.addFilm('Das Boot', ['de']);
    await server.send('POST', '/api/language/library-scan', {});
    await server.app.libraryScan.run();
    await server.addFilm('Heat', ['en']);
    server.probed.length = 0;

    const started = await server.send('POST', '/api/language/library-scan', {
      titleId: boot.title.id,
    });
    expect(started.status).toBe(202);
    await server.app.libraryScan.run();
    // Read again, though it was checked before. The library scan isn't due, so Heat waits.
    expect(server.probed).toEqual([boot.path]);
    expect(recheckRequests(server.database)).toEqual([]);

    const unknown = await server.send('POST', '/api/language/library-scan', {
      titleId: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a03',
    });
    expect(unknown.status).toBe(404);
  });

  it('drains the re-check requests', async () => {
    const server = await start();
    const boot = await server.addFilm('Das Boot', ['de']);
    requestRecheck(server.database, boot.title.id);
    const status = (await server.send('GET', '/api/system/status')).body as SystemStatus;
    expect(status.libraryScan?.waitingTitles).toBe(1);
    await server.app.libraryScan.run();
    expect(recheckRequests(server.database)).toEqual([]);
    expect(server.probed).toContain(boot.path);
    expect(await server.openItems()).toEqual([
      expect.objectContaining({ kind: 'library_mismatch', titleId: boot.title.id }),
    ]);
  });

  it('listens to untagged audio with the speech model', async () => {
    const server = await start();
    const film = await server.addFilm('Spirited Away', [undefined]);
    await server.app.libraryScan.run();
    expect(server.heard).toEqual(['a.wav']);
    expect(await server.openItems()).toEqual([
      expect.objectContaining({ titleId: film.title.id, kind: 'library_mismatch' }),
    ]);
  });
});

describe('the answers to a wrong library file', () => {
  it('"search again" searches for a replacement, and leaves the file where it is', async () => {
    const server = await start();
    const boot = await server.addFilm('Das Boot', ['de']);
    await server.app.libraryScan.run();
    const [item] = await server.openItems();

    const answered = await server.send('POST', `/api/attention/${item?.id ?? ''}/actions`, {
      action: 'search_again',
    });
    expect(answered.status).toBe(200);
    expect(answered.body).toMatchObject({ resolved: true });
    expect(server.searches).toEqual([{ titleId: boot.title.id }]);
    // Nothing moved or deleted: the importer replaces it when a replacement arrives.
    expect(await readdir(server.radarr)).toEqual(['Das Boot.mkv']);
    expect(await readFile(boot.path, 'utf8')).toBe('Das Boot');
    expect(server.database.files.listByTitle(boot.title.id)).toEqual([
      expect.objectContaining({ id: boot.file.id, path: boot.path }),
    ]);
  });

  it('blocklists the release a wrong file came from before searching', async () => {
    const server = await start();
    const boot = await server.addFilm('Das Boot', ['de']);
    const release = server.database.releases.record({
      titleId: boot.title.id,
      parsed: {
        rawTitle: 'Das.Boot.1981.1080p.BluRay.x264-GRP',
        alternativeTitles: [],
        seasons: [],
        episodes: [],
        absoluteEpisodes: [],
        complete: false,
        audioLanguages: ['en' as LanguageCode],
        subtitleLanguages: [],
        languageTokens: [],
        proper: false,
        repack: false,
      },
      releaseName: 'Das.Boot.1981.1080p.BluRay.x264-GRP',
      indexerId: IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000a'),
      downloadUrl: 'https://indexer.example/download/1.torrent',
      sizeBytes: 8,
      categories: [2000],
      attributes: {},
    });
    server.database.files.update(boot.file.id, { releaseId: release.id });
    await server.app.libraryScan.run();
    const [item] = await server.openItems();
    await server.send('POST', `/api/attention/${item?.id ?? ''}/actions`, {
      action: 'search_again',
    });
    expect(server.database.blocklist.list()).toEqual([
      expect.objectContaining({ releaseId: release.id, reason: 'bad_language' }),
    ]);
    expect(server.searches).toEqual([{ titleId: boot.title.id }]);
  });

  it('"keep" keeps the file, and no later scan asks again', async () => {
    const server = await start();
    const boot = await server.addFilm('Das Boot', ['de']);
    await server.app.libraryScan.run();
    const [item] = await server.openItems();

    const answered = await server.send('POST', `/api/attention/${item?.id ?? ''}/actions`, {
      action: 'keep_anyway',
    });
    expect(answered.status).toBe(200);
    expect(await server.openItems()).toEqual([]);
    expect(server.searches).toEqual([]);

    await server.send('POST', '/api/language/library-scan', { titleId: boot.title.id });
    await server.app.libraryScan.run();
    await server.send('POST', '/api/language/library-scan', {});
    await server.app.libraryScan.run();
    expect(await server.openItems()).toEqual([]);
    expect(await readFile(boot.path, 'utf8')).toBe('Das Boot');
  });
});
