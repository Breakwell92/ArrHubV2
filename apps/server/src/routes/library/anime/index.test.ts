import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LanguageCodeSchema, PluginError } from '@arrhub/contracts';
import type {
  LibraryTitle,
  LibraryTitleDetail,
  MetadataChildren,
  MetadataTitle,
  Problem,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { AnimeMapping, parseAnimeList, parseFribbList } from '@arrhub/media-anime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureContext } from '../../../app/feature.js';
import { asAdmin, createTestApp } from '../../../testing/app.js';
import library from '../index.js';
import { mappingJob } from './index.js';
import { refreshAnime, storeEpisodes } from './refresh.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const poster = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/extraLarge/bx154587-a.jpg';
const frieren: MetadataTitle = {
  mediaType: 'anime',
  title: 'Frieren: Beyond Journey’s End',
  originalTitle: '葬送のフリーレン',
  originalLanguage: LanguageCodeSchema.parse('ja'),
  year: 2023,
  releaseDate: '2023-09-29',
  externalIds: { anilist: '154587' },
  alternativeTitles: ['Sousou no Frieren'],
  posterUrl: poster,
  format: 'tv',
  episodeCount: 3,
};
const sequel: MetadataTitle = {
  ...frieren,
  title: 'Frieren: Beyond Journey’s End Season 2',
  year: 2026,
  releaseDate: '2099-01-16',
  externalIds: { anilist: '182255' },
  alternativeTitles: ['Sousou no Frieren 2nd Season'],
  episodeCount: 2,
  relations: [{ title: frieren.title, externalIds: { anilist: '154587' }, relation: 'prequel' }],
};
const film: MetadataTitle = {
  mediaType: 'anime',
  title: 'Your Name.',
  year: 2016,
  releaseDate: '2016-08-26',
  externalIds: { anilist: '21519' },
  alternativeTitles: ['Kimi no Na wa.'],
  format: 'movie',
  episodeCount: 1,
};
const episodes = (count: number): Extract<MetadataChildren, { kind: 'episodes' }> => ({
  kind: 'episodes',
  seasons: [{ seasonNumber: 1 }],
  episodes: Array.from({ length: count }, (_, index) => ({
    seasonNumber: 1,
    episodeNumber: index + 1,
    absoluteNumber: index + 1,
  })),
});

const start = async ({ anilist = true } = {}) => {
  const metadata = new FakeMetadataProvider({
    id: 'anilist',
    entries: [
      { title: frieren, children: episodes(3) },
      { title: sequel, children: episodes(2) },
      { title: film },
    ],
  });
  let context: FeatureContext | undefined;
  const features: Record<string, Feature> = {
    library,
    probe: (given) => {
      context = given;
    },
  };
  if (anilist) {
    features['metadata-anilist'] = (given) => {
      given.registry.metadata.register(metadata);
    };
  }
  const server = await createTestApp({ features });
  cleanups.push(() => server.app.close());
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      body: response.body ? response.json<unknown>() : undefined,
      text: response.body,
    };
  };
  const add = async (payload: object) => send('POST', '/api/library', payload);
  const added = async (payload: object = {}) =>
    (await add({ mediaType: 'anime', externalIds: { anilist: '154587' }, ...payload }))
      .body as LibraryTitleDetail;
  return { ...server, context, metadata, send, add, added };
};

const problem = ({ body }: { body: unknown }) => body as Problem;
const numbers = (detail: LibraryTitleDetail) =>
  detail.episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.absoluteNumber]);

describe('adding an anime', () => {
  it('adds it from AniList with its episodes, linked to TVDB, preferring English', async () => {
    const { add, database } = await start();
    const response = await add({
      mediaType: 'anime',
      externalIds: { anilist: '154587', tvdb: '424536' },
      rootFolder: join(tmpdir(), 'anime'),
    });
    expect(response.status).toBe(201);
    const anime = response.body as LibraryTitleDetail;
    expect(anime).toMatchObject({
      mediaType: 'anime',
      title: 'Frieren: Beyond Journey’s End',
      externalIds: { anilist: '154587', tvdb: '424536' },
      // What "original" means for this title, from AniList.
      originalLanguage: 'ja',
      languagePreference: 'english_preferred',
      monitored: true,
      status: 'wanted',
      files: [],
    });
    expect(anime.posterUrl).toMatch(/^\/api\/images\/[\w-]+$/);
    expect(response.text).not.toContain('anilist.co');
    expect(anime.seasons.map((s) => [s.seasonNumber, s.monitored, s.episodeCount])).toEqual([
      [1, true, 3],
    ]);
    expect(numbers(anime)).toEqual([
      [1, 1, 1],
      [1, 2, 2],
      [1, 3, 3],
    ]);
    expect(database.titles.listByExternalId('anime', 'tvdb', '424536')).toHaveLength(1);
  });

  it('numbers a sequel after its prequel, as TVDB does', async () => {
    const { added } = await start();
    const anime = await added({ externalIds: { anilist: '182255', tvdb: '424536' } });
    expect(numbers(anime)).toEqual([
      [2, 1, 4],
      [2, 2, 5],
    ]);
  });

  it('gives a film one episode', async () => {
    const { added } = await start();
    expect(numbers(await added({ externalIds: { anilist: '21519' } }))).toEqual([[1, 1, 1]]);
  });

  it('lists a film with the films, and the rest with TV', async () => {
    const { added, send } = await start();
    const film = await added({ externalIds: { anilist: '21519' } });
    const show = await added();
    expect(film.format).toBe('movie');
    const idsIn = async (section: string) =>
      (
        (await send('GET', `/api/library?section=${section}`)).body as { items: LibraryTitle[] }
      ).items.map(({ id }) => id);
    expect(await idsIn('films')).toEqual([film.id]);
    expect(await idsIn('tv')).toEqual([show.id]);
  });

  it('keeps the language preference given, else the anime default in the settings', async () => {
    const { added, database, send } = await start();
    const own = await added({ languagePreference: 'original_preferred' });
    expect(own.languagePreference).toBe('original_preferred');
    await send('DELETE', `/api/library/${own.id}`);
    database.settings.setLanguage({
      libraryDefault: 'english_required',
      animeDefault: 'any',
      confidenceThreshold: 0.8,
    });
    expect((await added()).languagePreference).toBe('any');
  });

  it('refuses what cannot be right, what AniList does not know and what is there', async () => {
    const { add, added } = await start();
    const noId = await add({ mediaType: 'anime', externalIds: { tvdb: '424536' } });
    expect(problem(noId).errors).toEqual([
      { path: 'body.externalIds', message: 'an anime needs an AniList id' },
    ]);
    expect((await add({ mediaType: 'anime', externalIds: { anilist: '1' } })).status).toBe(404);
    await added();
    const again = await add({ mediaType: 'anime', externalIds: { anilist: '154587' } });
    expect(again.status).toBe(409);
    // A sequel may share the TVDB id.
    const shared = { anilist: '182255', tvdb: '424536' };
    expect((await add({ mediaType: 'anime', externalIds: shared })).status).toBe(201);
  });

  it('says when AniList is not set up or does not answer', async () => {
    const without = await start({ anilist: false });
    expect(
      await without.add({ mediaType: 'anime', externalIds: { anilist: '154587' } }),
    ).toMatchObject({
      status: 502,
      body: { title: 'AniList is not set up, so anime cannot be looked up' },
    });
    const { add, metadata } = await start();
    metadata.fail('getChildren', new PluginError('rate_limited', 'AniList asked to slow down'));
    expect(await add({ mediaType: 'anime', externalIds: { anilist: '154587' } })).toMatchObject({
      status: 503,
      body: { title: 'AniList asked to slow down' },
    });
  });

  it('registers the anime module', async () => {
    const { context } = await start();
    expect(context?.registry.mediaTypes.get('anime')?.id).toBe('anime');
  });
});

describe('an anime in the library', () => {
  it('is listed, and downloaded once every episode has a file', async () => {
    const { send, database, added } = await start();
    const anime = await added();
    database.files.create({
      titleId: anime.id,
      episodeIds: anime.episodes.map(({ id }) => id),
      path: join(tmpdir(), 'Frieren - 001-003.mkv'),
      sizeBytes: 1,
    });
    const list = await send('GET', '/api/library?mediaType=anime');
    expect((list.body as { items: LibraryTitle[] }).items).toMatchObject([
      { title: 'Frieren: Beyond Journey’s End', status: 'downloaded' },
    ]);
  });
});

describe('refreshing episodes', () => {
  it('adds new episodes and keeps the numbering', async () => {
    const { database, metadata, added } = await start();
    const anime = await added({ externalIds: { anilist: '182255' } });
    metadata.entries = [
      { title: frieren, children: episodes(3) },
      { title: sequel, children: episodes(3) },
    ];
    await refreshAnime(database, metadata, anime);
    expect(database.episodes.listByTitle(anime.id).map((e) => e.absoluteNumber)).toEqual([4, 5, 6]);
  });

  it('learns the format of one added before formats were kept', async () => {
    const { database, metadata, added } = await start();
    const film = await added({ externalIds: { anilist: '21519' } });
    const old = database.titles.update(film.id, { format: null });
    expect(old?.format).toBeUndefined();
    if (old) await refreshAnime(database, metadata, old);
    expect(database.titles.get(film.id)?.format).toBe('movie');
  });

  it('runs as a job for every anime', async () => {
    const { context, database, metadata, added } = await start();
    const anime = await added();
    metadata.entries = [{ title: frieren, children: episodes(4) }];
    context?.jobs.runNow('anime.refresh');
    await vi.waitFor(() => {
      expect(database.episodes.listByTitle(anime.id)).toHaveLength(4);
    });
  });
});

describe('renumbering episodes', () => {
  // As below: Frieren's second season placed after episode 3 of season 1.
  const mapping = AnimeMapping.join(
    parseAnimeList(
      '<anime-list><anime anidbid="18886" tvdbid="424536" defaulttvdbseason="1" episodeoffset="3"/></anime-list>',
    ),
    parseFribbList([{ anidb_id: 18886, anilist_id: 182255, tvdb_id: 424536 }]),
  );
  const stored = (database: Awaited<ReturnType<typeof start>>['database'], id: string) =>
    database.episodes
      .listByTitle(id as LibraryTitleDetail['id'])
      .map((e) => [e.seasonNumber, e.episodeNumber, e.absoluteNumber]);
  const withFile = async () => {
    const server = await start();
    // Added before there was a mapping, so numbered by its prequel: season 2.
    const anime = await server.added({ externalIds: { anilist: '182255' } });
    const [first] = anime.episodes;
    if (!first) throw new Error('no episodes');
    const file = server.database.files.create({
      titleId: anime.id,
      episodeIds: [first.id],
      path: join(tmpdir(), 'Frieren', 'Season 02', 'Frieren - S02E01.mkv'),
      sizeBytes: 1,
    });
    return { ...server, anime, first, file };
  };

  it("moves an episode with a file to the mapping's numbers, keeping the file", async () => {
    const { database, metadata, anime, first, file } = await withFile();
    await refreshAnime(database, metadata, anime, {}, mapping);
    expect(stored(database, anime.id)).toEqual([
      [1, 4, 4],
      [1, 5, 5],
    ]);
    const [moved] = database.episodes.listByTitle(anime.id);
    expect(moved?.id).toBe(first.id);
    // The row moved, so the file is linked to the new numbers. It keeps its name on disk.
    expect(database.files.get(file.id)).toMatchObject({
      episodeIds: [first.id],
      path: file.path,
    });
    expect(database.seasons.listByTitle(anime.id).map((s) => s.seasonNumber)).toEqual([1]);
  });

  it('merges the duplicates an earlier refresh left behind', async () => {
    const { database, metadata, anime, file } = await withFile();
    // As refreshes did before: new rows, with the old one kept for its file.
    storeEpisodes(
      database,
      anime,
      {
        kind: 'episodes',
        seasons: [{ seasonNumber: 1 }],
        episodes: [
          { seasonNumber: 1, episodeNumber: 4, absoluteNumber: 4 },
          { seasonNumber: 1, episodeNumber: 5, absoluteNumber: 5 },
        ],
      },
      { sameAbsolute: false },
    );
    expect(stored(database, anime.id)).toEqual([
      [1, 4, 4],
      [1, 5, 5],
      [2, 1, 4],
    ]);
    await refreshAnime(database, metadata, anime, {}, mapping);
    expect(stored(database, anime.id)).toEqual([
      [1, 4, 4],
      [1, 5, 5],
    ]);
    const [kept] = database.episodes.listByTitle(anime.id);
    expect(database.files.get(file.id)?.episodeIds).toEqual([kept?.id]);
  });

  it('moves a run of episodes along by one, each with its own file', async () => {
    const { database, added } = await start();
    const anime = await added();
    const ids = anime.episodes.map((e) => e.id);
    for (const [index, id] of ids.entries()) {
      database.files.create({
        titleId: anime.id,
        episodeIds: [id],
        path: join(tmpdir(), `Frieren - ${String(index + 1)}.mkv`),
        sizeBytes: 1,
      });
    }
    const shifted = [1, 2, 3].map((n) => ({
      seasonNumber: 1,
      episodeNumber: n + 1,
      absoluteNumber: n,
    }));
    storeEpisodes(database, anime, {
      kind: 'episodes',
      seasons: [{ seasonNumber: 1 }],
      episodes: shifted,
    });
    expect(stored(database, anime.id)).toEqual([
      [1, 2, 1],
      [1, 3, 2],
      [1, 4, 3],
    ]);
    expect(database.episodes.listByTitle(anime.id).map((e) => e.id)).toEqual(ids);
  });

  it('keeps the old episode beside the new when absolute numbers may name others', async () => {
    const { database, anime } = await withFile();
    storeEpisodes(
      database,
      anime,
      {
        kind: 'episodes',
        seasons: [{ seasonNumber: 1 }],
        episodes: [{ seasonNumber: 1, episodeNumber: 4, absoluteNumber: 4 }],
      },
      { sameAbsolute: false },
    );
    expect(stored(database, anime.id)).toEqual([
      [1, 4, 4],
      [2, 1, 4],
    ]);
  });
});

describe('the community mapping', () => {
  // Frieren's second season placed as if it were a split cour of season 1, unlike its prequels.
  const xml = `<anime-list>
    <anime anidbid="18886" tvdbid="424536" defaulttvdbseason="1" episodeoffset="3"><name>Sousou no Frieren (2026)</name></anime>
  </anime-list>`;
  const json = JSON.stringify([{ anidb_id: 18886, anilist_id: 182255, tvdb_id: 424536 }]);
  const serve = (fail = false) => {
    const fetch = vi.fn((url: string) =>
      fail
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(new Response(url.endsWith('.xml') ? xml : json)),
    );
    vi.stubGlobal('fetch', fetch);
    cleanups.push(() => vi.unstubAllGlobals());
    return fetch;
  };
  const begin = async () => {
    const server = await start();
    const dataDir = server.context?.config.dataDir ?? '';
    cleanups.push(() => {
      rmSync(dataDir, { recursive: true, force: true });
    });
    return { ...server, file: join(dataDir, 'cache', 'anime-mapping.json') };
  };

  it('is downloaded weekly, kept in the data folder, and numbers anime added after', async () => {
    const fetch = serve();
    const { context, file, added } = await begin();
    expect(context?.jobs.runNow(mappingJob)).toBe(true);
    await vi.waitFor(() => {
      expect(existsSync(file)).toBe(true);
    });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://raw.githubusercontent.com/Anime-Lists/anime-lists/master/anime-list.xml',
      'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json',
    ]);
    // By the mapping: season 1 after episode 3. Absolute numbers still follow the prequel.
    expect(numbers(await added({ externalIds: { anilist: '182255' } }))).toEqual([
      [1, 4, 4],
      [1, 5, 5],
    ]);
  });

  it('leaves anime numbered by their prequels when it cannot be fetched, and tries again', async () => {
    serve(true);
    const { context, file, lines, added } = await begin();
    context?.jobs.runNow(mappingJob);
    await vi.waitFor(() => {
      expect(lines.join('\n')).toContain('the anime mapping could not be fetched');
    });
    expect(existsSync(file)).toBe(false);
    // The retry is waiting, so another can't be added.
    expect(context?.jobs.once({ name: `${mappingJob}.retry`, run: () => undefined })).toBe(false);
    expect(numbers(await added({ externalIds: { anilist: '182255' } }))).toEqual([
      [2, 1, 4],
      [2, 2, 5],
    ]);
  });
});
