import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  LibraryImportResult,
  MetadataChildren,
  MetadataTitle,
  UnmappedFolders,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import language from '../language/index.js';
import library from '../library/index.js';
import metadataSearch from '../metadata-search/index.js';
import quality from '../quality/index.js';
import settings from '../settings/index.js';
import libraryImport from './index.js';

interface Answer<T> {
  status: number;
  body: T;
}

const cleanups: (() => unknown)[] = [];
const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('It is missing');
  return value;
};
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const apex: MetadataTitle = {
  mediaType: 'film',
  title: 'Apex',
  year: 2026,
  externalIds: { tmdb: '1001' },
  alternativeTitles: [],
};
const arrow: MetadataTitle = {
  mediaType: 'series',
  title: 'Arrow',
  year: 2012,
  externalIds: { tmdb: '1412', tvdb: '257655' },
  alternativeTitles: [],
};
const arrowEpisodes: MetadataChildren = {
  kind: 'episodes',
  seasons: [{ seasonNumber: 1 }, { seasonNumber: 7 }],
  episodes: [
    { seasonNumber: 1, episodeNumber: 1 },
    { seasonNumber: 1, episodeNumber: 2 },
    { seasonNumber: 7, episodeNumber: 9 },
  ],
};

const write = async (path: string, bytes = 5) => {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, 'x'.repeat(bytes));
};

const start = async () => {
  const media = await mkdtemp(join(tmpdir(), 'arrhub-library-import-'));
  cleanups.push(() => rm(media, { recursive: true, force: true }));
  const movies = join(media, 'Movies');
  const shows = join(media, 'TV Shows');
  await write(join(movies, 'Apex (2026)', 'Apex.2026.2160p.WEB-DL.mkv'), 50);
  await write(join(movies, 'Apex (2026)', 'Sample', 'sample.mkv'), 2);
  await write(join(movies, 'Apex (2026)', 'notes.txt'));
  await write(join(movies, 'Unknown Thing', 'video.mp4'));
  await write(join(shows, 'Arrow', 'Season 1', 'Arrow.S01E01.1080p.mkv'));
  await write(join(shows, 'Arrow', 'Season 1', '02 - Honor Thy Father.mkv'));
  await write(join(shows, 'Arrow', 'Arrow - S07E09 - Elseworlds, Part 2.mkv'));
  await write(join(shows, 'Arrow', 'Extras', 'Behind the scenes.mkv'));

  const tmdb = new FakeMetadataProvider({
    entries: [{ title: apex }, { title: arrow, children: arrowEpisodes }],
  });
  const features: Record<string, Feature> = {
    language,
    library,
    quality,
    settings,
    'metadata-search': metadataSearch,
    'library-import': libraryImport,
    'metadata-tmdb': (context) => {
      context.registry.metadata.register(tmdb);
    },
  };
  const server = await createTestApp({
    features,
    config: { mediaRoots: [media], defaultIndexers: false },
  });
  cleanups.push(() => server.app.close());
  const send = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const response = await server.app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  await send('PATCH', '/api/settings', {
    mediaFolders: [
      { mediaType: 'film', path: movies },
      { mediaType: 'series', path: shows },
    ],
  });
  return { ...server, send, media, movies, shows };
};

describe('adding titles from folders already in the library', () => {
  it('lists folders no title holds, with a match for each it can find', async () => {
    const { send, movies } = await start();
    const { status, body } = (await send(
      'GET',
      '/api/library-folders/unmapped?mediaType=film',
    )) as Answer<UnmappedFolders>;
    expect(status).toBe(200);
    expect(body.mediaFolder).toBe(movies);
    expect(body.folders).toHaveLength(2);
    const [found, unknown] = body.folders;
    expect(found).toMatchObject({
      path: join(movies, 'Apex (2026)'),
      title: 'Apex',
      year: 2026,
      videoFiles: 2,
      sizeBytes: 52,
      match: { title: 'Apex', externalIds: { tmdb: '1001' } },
    });
    expect(unknown).toMatchObject({ name: 'Unknown Thing', videoFiles: 1 });
    expect(unknown?.match).toBeUndefined();
  });

  it('adds a film with its biggest file in place, and then no longer lists it', async () => {
    const { send, movies, database } = await start();
    const folder = join(movies, 'Apex (2026)');
    const before = await readdir(folder, { recursive: true });
    const film = join(folder, 'Apex.2026.2160p.WEB-DL.mkv');
    const sizeBefore = (await stat(film)).size;

    const { body } = (await send('POST', '/api/library-folders/import', {
      mediaType: 'film',
      folders: [{ path: folder, externalIds: { tmdb: '1001' } }],
    })) as Answer<LibraryImportResult>;
    const [result] = body.results;
    expect(result).toMatchObject({ status: 'added', filesRecorded: 1, filesSkipped: 1 });
    const title = must(database.titles.get(must(must(result).titleId)));
    expect(title).toMatchObject({ title: 'Apex', rootFolder: movies, folder, monitored: true });
    expect(database.files.listByTitle(title.id).map(({ path }) => path)).toEqual([film]);

    // Nothing on disk changed.
    expect(await readdir(folder, { recursive: true })).toEqual(before);
    expect((await stat(film)).size).toBe(sizeBefore);

    const again = (await send(
      'GET',
      '/api/library-folders/unmapped?mediaType=film',
    )) as Answer<UnmappedFolders>;
    expect(again.body.folders.map(({ name }) => name)).toEqual(['Unknown Thing']);
  });

  it('adds a series and records each file against the episodes its name gives', async () => {
    const { send, shows, database } = await start();
    const folder = join(shows, 'Arrow');
    const { body } = (await send('POST', '/api/library-folders/import', {
      mediaType: 'series',
      folders: [{ path: folder, externalIds: { tmdb: '1412' }, monitored: false }],
    })) as Answer<LibraryImportResult>;
    const [result] = body.results;
    // S01E01, 02 in "Season 1", and S07E09. The extra has no episode.
    expect(result).toMatchObject({ status: 'added', filesRecorded: 3, filesSkipped: 1 });
    const titleId = must(must(result).titleId);
    const episodes = database.episodes.listByTitle(titleId);
    const numbered = (id: string) => {
      const episode = episodes.find((one) => one.id === id);
      return `S${String(episode?.seasonNumber)}E${String(episode?.episodeNumber)}`;
    };
    const recorded = database.files
      .listByTitle(titleId)
      .flatMap(({ episodeIds }) => episodeIds.map(numbered))
      .sort();
    expect(recorded).toEqual(['S1E1', 'S1E2', 'S7E9']);
    expect(database.titles.get(titleId)).toMatchObject({ monitored: false, folder });
  });

  it('refuses a folder outside the library folder or one a title holds', async () => {
    const { send, media, movies } = await start();
    const outside = (await send('POST', '/api/library-folders/import', {
      mediaType: 'film',
      folders: [{ path: join(media, 'TV Shows', 'Arrow'), externalIds: { tmdb: '1001' } }],
    })) as Answer<LibraryImportResult>;
    expect(outside.body.results[0]).toMatchObject({ status: 'failed', filesRecorded: 0 });

    const folder = { path: join(movies, 'Apex (2026)'), externalIds: { tmdb: '1001' } };
    await send('POST', '/api/library-folders/import', { mediaType: 'film', folders: [folder] });
    const twice = (await send('POST', '/api/library-folders/import', {
      mediaType: 'film',
      folders: [folder],
    })) as Answer<LibraryImportResult>;
    expect(twice.body.results[0]).toMatchObject({
      status: 'failed',
      reason: expect.stringContaining('a title already holds it') as unknown,
    });
  });

  it('adds nothing for a folder whose files name no episode, and lists it again', async () => {
    const { send, shows, database } = await start();
    await write(join(shows, 'Arrow Odds', 'random clip.mkv'));
    const folder = join(shows, 'Arrow Odds');
    const { body } = (await send('POST', '/api/library-folders/import', {
      mediaType: 'series',
      folders: [{ path: folder, externalIds: { tmdb: '1412' } }],
    })) as Answer<LibraryImportResult>;
    expect(body.results[0]).toMatchObject({
      status: 'failed',
      reason: 'None of its video files names an episode of this title',
    });
    expect(database.titles.list()).toEqual([]);
    const listed = (await send(
      'GET',
      '/api/library-folders/unmapped?mediaType=series',
    )) as Answer<UnmappedFolders>;
    expect(listed.body.folders.map(({ name }) => name)).toContain('Arrow Odds');
  });

  it('lists nothing while the type has no media folder', async () => {
    const { send } = await start();
    const { body } = (await send(
      'GET',
      '/api/library-folders/unmapped?mediaType=anime',
    )) as Answer<UnmappedFolders>;
    expect(body).toEqual({ folders: [] });
  });
});
