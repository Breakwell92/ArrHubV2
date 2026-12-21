import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LanguageVerdictSchema } from '@arrhub/contracts';
import type {
  DownloadItemId,
  FileSubtitles,
  ImportResultId,
  LanguageCode,
  LanguageVerdict,
  MediaInfo,
  TitleSubtitles,
} from '@arrhub/contracts';
import type { SubtitleQuery, SubtitleResult } from '@arrhub/media-files';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { FeatureContext } from '../../app/feature.js';
import { defineFeature } from '../../app/feature.js';
import type { Config } from '../../config/config.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createSubtitlesFeature, noAccountMessage, noKeyMessage } from './index.js';
import type { SubtitlesOptions } from './index.js';
import { recordsKey } from './records.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const day = 24 * 60 * 60_000;
const checkedAt = '2026-12-20T10:00:00.000Z';

/** What the language check read from a downloaded file. */
const verdictOf = (audio: string[], subtitles: string[] = []) =>
  LanguageVerdictSchema.parse({
    audioLanguages: audio,
    subtitleLanguages: subtitles,
    confidence: 0.95,
    decidingStage: 'downloaded_file_check',
    reasons: ['read from the file'],
    signals: [
      {
        stage: 'downloaded_file_check',
        audioLanguages: audio,
        subtitleLanguages: subtitles,
        confidence: 0.95,
        reasons: ['read from the file'],
        checkedAt,
      },
    ],
    checkedAt,
  });

const result = (id: number, attributes: Partial<SubtitleResult['attributes']> = {}) => ({
  id: String(id),
  attributes: { language: 'en', files: [{ file_id: id * 10 }], ...attributes },
});

interface StartOptions {
  /** What every search finds. Nothing unless given. */
  found?: SubtitleResult[];
  /** Leave out the fake client, as on a server without a key. */
  noClient?: boolean;
  config?: Partial<Config>;
  probe?: SubtitlesOptions['probe'];
}

const start = async ({ found = [], noClient = false, config = {}, probe }: StartOptions = {}) => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-subtitles-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const library = join(folder, 'library');
  await mkdir(join(library, 'Spirited Away (2001)'), { recursive: true });
  await mkdir(join(folder, 'outside'));

  const searches: SubtitleQuery[] = [];
  const downloads: number[] = [];
  const client = {
    search: (query: SubtitleQuery) => {
      searches.push(query);
      return Promise.resolve(found);
    },
    download: (fileId: number) => {
      downloads.push(fileId);
      return Promise.resolve({
        content: new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\nHello.\n'),
      });
    },
  };
  let time = new Date('2026-12-21T10:00:00.000Z');
  let context: FeatureContext | undefined;
  const server = await createTestApp({
    config: { mediaRoots: [library], ...config },
    features: {
      subtitles: createSubtitlesFeature({
        ...(!noClient && { client }),
        hash: () => Promise.resolve('0123456789abcdef'),
        probe: probe ?? (() => Promise.reject(new Error('no ffprobe'))),
        now: () => time,
      }),
      zz: defineFeature((given) => {
        context = given;
      }),
    },
  });
  cleanups.push(() => server.app.close());
  const { app, database } = server;

  const film = database.titles.create({
    title: 'Spirited Away',
    mediaType: 'film',
    year: 2001,
    originalLanguage: 'ja' as LanguageCode,
    languagePreference: 'original_preferred',
    externalIds: { tmdb: '129', imdb: 'tt0245429' },
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
  });
  /** Null for a file the language check hasn't read. */
  const addFile = async (path: string, verdict: LanguageVerdict | null = verdictOf(['ja'])) => {
    await writeFile(path, 'video');
    return database.files.create({
      titleId: film.id,
      episodeIds: [],
      path,
      sizeBytes: 5,
      ...(verdict && { verdict }),
    });
  };
  const video = join(library, 'Spirited Away (2001)', 'Spirited Away (2001).mkv');
  const file = await addFile(video);

  const get = async (url: string) => {
    const response = await app.inject({ method: 'GET', url, headers: asAdmin });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  const titleSubtitles = async (titleId: string) =>
    (await get(`/api/subtitles/titles/${titleId}`)).body as TitleSubtitles;
  const fileSubtitles = async (fileId: string) =>
    (await get(`/api/subtitles/files/${fileId}`)).body as FileSubtitles;
  const find = async (fileId: string) => {
    const response = await app.inject({
      method: 'POST',
      url: `/api/subtitles/files/${fileId}/find`,
      headers: asAdmin,
    });
    return { status: response.statusCode, body: response.json<FileSubtitles>() };
  };
  const records = () => database.settings.get(recordsKey, z.record(z.string(), z.unknown())) ?? {};
  const ready = () => {
    if (!context) throw new Error('The test feature did not load');
    return context;
  };
  return {
    app,
    database,
    folder,
    library,
    film,
    file,
    video,
    addFile,
    searches,
    downloads,
    get,
    titleSubtitles,
    fileSubtitles,
    find,
    records,
    context: ready,
    setTime: (next: Date) => {
      time = next;
    },
  };
};

describe('subtitles without a key', () => {
  it('says what is missing, and refuses a search', async () => {
    const server = await start({ noClient: true });
    const body = await server.titleSubtitles(server.film.id);
    expect(body).toMatchObject({ enabled: false, message: noKeyMessage });
    expect(body.files[0]).toMatchObject({ english: 'none', needed: true });
    const { status, body: problem } = await server.find(server.file.id);
    expect(status).toBe(503);
    expect(problem).toMatchObject({ title: noKeyMessage });
  });

  it('asks for the account when there is only a key', async () => {
    const server = await start({
      noClient: true,
      config: { secrets: { opensubtitles: 'an-api-key-123' } },
    });
    const body = await server.titleSubtitles(server.film.id);
    expect(body).toMatchObject({ enabled: false, message: noAccountMessage });
  });
});

describe('subtitle routes', () => {
  it("lists a title's files, with what each has", async () => {
    const server = await start();
    const other = await server.addFile(
      join(server.library, 'Spirited Away (2001)', 'Spirited Away (2001) - Dub.mkv'),
      verdictOf(['ja', 'en']),
    );
    await writeFile(
      join(server.library, 'Spirited Away (2001)', 'Spirited Away (2001).fr.srt'),
      'x',
    );
    const body = await server.titleSubtitles(server.film.id);
    expect(body.enabled).toBe(true);
    expect(body.message).toBeUndefined();
    const byId = new Map(body.files.map((entry) => [entry.fileId, entry]));
    expect(byId.get(server.file.id)).toEqual({
      fileId: server.file.id,
      english: 'none',
      needed: true,
      sidecars: [
        {
          fileName: 'Spirited Away (2001).fr.srt',
          language: 'fr',
          forced: false,
          hearingImpaired: false,
          playable: true,
        },
      ],
    });
    // English audio needs no subtitles.
    expect(byId.get(other.id)).toMatchObject({ needed: false });
    expect((await server.get(`/api/subtitles/titles/${randomUUID()}`)).status).toBe(404);
  });

  it('finds and saves subtitles when asked, named for Plex', async () => {
    const server = await start({ found: [result(1, { moviehash_match: true })] });
    const { status, body } = await server.find(server.file.id);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      english: 'beside',
      needed: false,
      search: { status: 'saved', fileName: 'Spirited Away (2001).en.srt', attempts: 0 },
    });
    expect(body.search?.nextAttemptAt).toBeUndefined();
    expect(server.searches).toEqual([{ movieHash: '0123456789abcdef' }]);
    expect(server.downloads).toEqual([10]);
    const saved = join(server.library, 'Spirited Away (2001)', 'Spirited Away (2001).en.srt');
    expect(await readFile(saved, 'utf8')).toContain('Hello.');
  });

  it('searches by IMDb id when the hash finds nothing, and tries again tomorrow', async () => {
    const server = await start();
    const { body } = await server.find(server.file.id);
    expect(server.searches).toEqual([
      { movieHash: '0123456789abcdef' },
      { type: 'movie', imdbId: 'tt0245429' },
    ]);
    expect(body.search).toEqual({
      status: 'not_found',
      at: '2026-12-21T10:00:00.000Z',
      attempts: 1,
      nextAttemptAt: '2026-12-22T10:00:00.000Z',
    });
  });

  it('says the file has English subtitles inside, read by ffprobe, without searching', async () => {
    const probe = (): Promise<MediaInfo> =>
      Promise.resolve({
        container: 'matroska',
        durationSeconds: 10,
        audio: [{ index: 1, codec: 'aac', channels: 2, language: 'ja' as LanguageCode }],
        subtitles: [{ index: 2, codec: 'subrip', language: 'en' as LanguageCode }],
      });
    const server = await start({ probe });
    const unread = await server.addFile(
      join(server.library, 'Spirited Away (2001)', 'Spirited Away (2001) - Other.mkv'),
      // No check of the file yet.
      null,
    );
    const { body } = await server.find(unread.id);
    expect(body.search?.status).toBe('present');
    expect(server.searches).toEqual([]);
  });

  it('refuses a file outside the media folders', async () => {
    const server = await start({ found: [result(1, { moviehash_match: true })] });
    const outside = await server.addFile(join(server.folder, 'outside', 'Film.mkv'));
    const { status } = await server.find(outside.id);
    expect(status).toBe(422);
    expect(server.searches).toEqual([]);
    expect((await server.find(randomUUID())).status).toBe(404);
  });

  it('serves a subtitle beside the file as WebVTT, and nothing else', async () => {
    const server = await start();
    const folder = join(server.library, 'Spirited Away (2001)');
    await writeFile(
      join(folder, 'Spirited Away (2001).en.srt'),
      '1\r\n00:00:01,000 --> 00:00:02,500\r\nHi.\r\n',
    );
    await writeFile(join(folder, 'Spirited Away (2001).en.ass'), '[Script Info]');
    const url = (name: string) =>
      `/api/subtitles/files/${server.file.id}/sidecars/${encodeURIComponent(name)}`;
    const { status, body } = await server.get(url('Spirited Away (2001).en.srt'));
    expect(status).toBe(200);
    expect(body).toEqual({
      fileName: 'Spirited Away (2001).en.srt',
      language: 'en',
      vtt: 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.500\nHi.\n',
    });
    expect((await server.get(url('Spirited Away (2001).en.ass'))).status).toBe(422);
    expect((await server.get(url('../../outside/Spirited Away (2001).en.srt'))).status).toBe(404);
    expect((await server.get(url('Other.en.srt'))).status).toBe(404);
  });
});

describe('searching by itself', () => {
  it('searches after an import, only for files that need subtitles', async () => {
    const server = await start({ found: [result(1, { moviehash_match: true })] });
    const dubbed = await server.addFile(
      join(server.library, 'Spirited Away (2001)', 'Spirited Away (2001) - Dub.mkv'),
      verdictOf(['en']),
    );
    server.context().events.publish({
      type: 'import_done',
      result: {
        id: randomUUID() as ImportResultId,
        downloadItemId: randomUUID() as DownloadItemId,
        titleId: server.film.id,
        status: 'imported',
        files: [server.file, dubbed].map(({ path }) => ({
          sourcePath: path,
          destinationPath: path,
          sizeBytes: 5,
        })),
        createdAt: '2026-12-21T10:00:00.000Z',
      },
    });
    await vi.waitFor(() => {
      expect(Object.keys(server.records())).toEqual([server.file.id]);
    });
    expect(server.downloads).toEqual([10]);
  });

  it('tries again daily for a week, then weekly, and stops once there are subtitles', async () => {
    const server = await start();
    await server.find(server.file.id);
    const { jobs } = server.context();
    const runRetry = async () => {
      const searchesBefore = server.searches.length;
      jobs.runNow('subtitles.retry');
      await vi.waitFor(() => {
        expect(server.searches.length).toBeGreaterThan(searchesBefore);
      });
    };
    // Not yet due: nothing happens.
    jobs.runNow('subtitles.retry');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(server.searches).toHaveLength(2);

    let time = new Date('2026-12-21T10:00:00.000Z').getTime();
    for (let attempt = 2; attempt <= 7; attempt += 1) {
      time += day;
      server.setTime(new Date(time));
      await runRetry();
      await vi.waitFor(async () => {
        const body = await server.fileSubtitles(server.file.id);
        expect(body.search?.attempts).toBe(attempt);
      });
    }
    const body = await server.fileSubtitles(server.file.id);
    // Seven searches a day apart, then a week.
    expect(Date.parse(body.search?.nextAttemptAt ?? '') - time).toBe(7 * day);

    // English subtitles added by hand: the next run drops the schedule without searching.
    await writeFile(
      join(server.library, 'Spirited Away (2001)', 'Spirited Away (2001).en.srt'),
      'mine',
    );
    server.setTime(new Date(time + 8 * day));
    const before = server.searches.length;
    jobs.runNow('subtitles.retry');
    await vi.waitFor(async () => {
      const after = await server.fileSubtitles(server.file.id);
      expect(after.search?.nextAttemptAt).toBeUndefined();
    });
    expect(server.searches).toHaveLength(before);
  });
});
