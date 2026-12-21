import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PluginError } from '@arrhub/contracts';
import type {
  LibraryTitle,
  LibraryTitleDetail,
  MetadataChildren,
  MetadataTitle,
  Problem,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureContext } from '../../../app/feature.js';
import { asAdmin, createTestApp } from '../../../testing/app.js';
import library from '../index.js';
import { refreshSeasons } from './refresh.js';
import { localDate } from './today.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const severance: MetadataTitle = {
  mediaType: 'series',
  title: 'Severance',
  year: 2022,
  externalIds: { tmdb: '95396', tvdb: '371980', imdb: 'tt11280740' },
  alternativeTitles: [],
  posterUrl: 'https://image.tmdb.org/t/p/w500/severance.jpg',
};
const today = localDate();
const children = (): Extract<MetadataChildren, { kind: 'episodes' }> => ({
  kind: 'episodes',
  seasons: [
    { seasonNumber: 0, name: 'Specials' },
    { seasonNumber: 1, name: 'Season 1' },
    { seasonNumber: 2, name: 'Season 2' },
  ],
  episodes: [
    { seasonNumber: 0, episodeNumber: 1, title: 'Inside Lumon' },
    { seasonNumber: 1, episodeNumber: 1, title: 'Good News About Hell', airDate: '2022-02-18' },
    { seasonNumber: 1, episodeNumber: 2, title: 'Half Loop', airDate: '2022-02-18' },
    { seasonNumber: 2, episodeNumber: 1, title: 'Hello, Ms. Cobel', airDate: '2099-01-17' },
  ],
});

const frieren: MetadataTitle = {
  mediaType: 'anime',
  title: 'Frieren: Beyond Journey’s End',
  year: 2023,
  releaseDate: '2023-09-29',
  externalIds: { anilist: '154587' },
  alternativeTitles: [],
  format: 'tv',
  episodeCount: 3,
};
const sequel: MetadataTitle = {
  ...frieren,
  title: 'Frieren: Beyond Journey’s End Season 2',
  externalIds: { anilist: '182255' },
  episodeCount: 2,
  relations: [{ title: frieren.title, externalIds: { anilist: '154587' }, relation: 'prequel' }],
};
const animeEpisodes = (count: number): Extract<MetadataChildren, { kind: 'episodes' }> => ({
  kind: 'episodes',
  seasons: [{ seasonNumber: 1 }],
  episodes: Array.from({ length: count }, (_, index) => ({
    seasonNumber: 1,
    episodeNumber: index + 1,
    absoluteNumber: index + 1,
  })),
});

const start = async ({ tmdb = true } = {}) => {
  const metadata = new FakeMetadataProvider({
    entries: [{ title: severance, children: children() }],
  });
  const anilist = new FakeMetadataProvider({
    id: 'anilist',
    entries: [
      { title: frieren, children: animeEpisodes(3) },
      { title: sequel, children: animeEpisodes(2) },
    ],
  });
  let context: FeatureContext | undefined;
  const features: Record<string, Feature> = {
    library,
    probe: (given) => {
      context = given;
    },
    'metadata-anilist': (given) => {
      given.registry.metadata.register(anilist);
    },
  };
  if (tmdb) {
    features['metadata-tmdb'] = (given) => {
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
    (await add({ mediaType: 'series', externalIds: { tmdb: '95396' }, ...payload }))
      .body as LibraryTitleDetail;
  return { ...server, context, metadata, send, add, added };
};

const problem = ({ body }: { body: unknown }) => body as Problem;
const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('missing');
  return value;
};

describe('adding a series', () => {
  it('adds it from TMDB with its seasons and episodes, monitoring all but specials', async () => {
    const { add, database } = await start();
    const response = await add({
      mediaType: 'series',
      externalIds: { tvdb: '371980' },
      rootFolder: join(tmpdir(), 'tv'),
    });
    expect(response.status).toBe(201);
    const series = response.body as LibraryTitleDetail;
    expect(series).toMatchObject({
      mediaType: 'series',
      title: 'Severance',
      year: 2022,
      monitored: true,
      status: 'wanted',
      rootFolder: join(tmpdir(), 'tv'),
      files: [],
    });
    expect(series.posterUrl).toMatch(/^\/api\/images\/[\w-]+$/);
    expect(response.text).not.toContain('tmdb.org');
    expect(series.seasons.map((s) => [s.seasonNumber, s.monitored, s.episodeCount])).toEqual([
      [0, false, 1],
      [1, true, 2],
      [2, true, 1],
    ]);
    expect(series.episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.monitored])).toEqual([
      [0, 1, false],
      [1, 1, true],
      [1, 2, true],
      [2, 1, true],
    ]);
    expect(series.episodes[1]?.seasonId).toBe(series.seasons[1]?.id);
    expect(database.episodes.listByTitle(series.id)).toHaveLength(4);
  });

  it('adds it unmonitored, with nothing monitored', async () => {
    const { added } = await start();
    const series = await added({ monitored: false });
    expect(series.status).toBe('missing');
    expect([...series.seasons, ...series.episodes].some((item) => item.monitored)).toBe(false);
  });

  it('refuses a series already in the library, by any id', async () => {
    const { add, added } = await start();
    await added();
    for (const externalIds of [{ tmdb: '95396' }, { tvdb: '371980' }, { imdb: 'tt11280740' }]) {
      const again = await add({ mediaType: 'series', externalIds });
      expect(again.status).toBe(409);
      expect(problem(again).title).toBe('Severance is already in the library');
    }
  });

  it('refuses what cannot be right, and what TMDB does not know', async () => {
    const { add } = await start();
    const noId = await add({ mediaType: 'series', externalIds: { anilist: '1' } });
    expect(problem(noId).errors).toEqual([
      { path: 'body.externalIds', message: 'a series needs a TMDB, TVDB or IMDb id' },
    ]);
    expect((await add({ mediaType: 'series', externalIds: { tmdb: '1' } })).status).toBe(404);
    const relative = await add({
      mediaType: 'series',
      externalIds: { tmdb: '95396' },
      rootFolder: 'tv',
    });
    expect(relative.status).toBe(400);
  });

  it('says when TMDB is not set up or does not answer', async () => {
    const without = await start({ tmdb: false });
    expect(
      await without.add({ mediaType: 'series', externalIds: { tmdb: '95396' } }),
    ).toMatchObject({
      status: 503,
      body: { title: 'There is no TMDB key, so series cannot be looked up' },
    });
    const { add, metadata } = await start();
    metadata.fail('getChildren', new PluginError('unreachable', 'TMDB did not answer in time'));
    expect(await add({ mediaType: 'series', externalIds: { tmdb: '95396' } })).toMatchObject({
      status: 502,
      body: { title: 'TMDB did not answer in time' },
    });
  });

  it('registers the series module', async () => {
    const { context } = await start();
    expect(context?.registry.mediaTypes.get('series')?.id).toBe('series');
  });
});

describe('a series in the library', () => {
  it('is downloaded once every episode out has a file', async () => {
    const { send, database, added } = await start();
    const series = await added();
    const [, first, second] = series.episodes.map(({ id }) => id);
    database.files.create({
      titleId: series.id,
      episodeIds: [must(first), must(second)],
      path: join(tmpdir(), 'Severance - S01E01-E02.mkv'),
      sizeBytes: 1,
    });
    const list = await send('GET', '/api/library?mediaType=series');
    expect((list.body as { items: LibraryTitle[] }).items).toMatchObject([
      { title: 'Severance', status: 'downloaded' },
    ]);
    expect(await send('GET', `/api/library/${series.id}`)).toMatchObject({
      status: 200,
      body: { status: 'downloaded', files: [{ episodeIds: [first, second] }] },
    });
  });

  it('monitors a season and its episodes, or one episode', async () => {
    const { send, added } = await start();
    const series = await added();
    const [, seasonOne] = series.seasons;
    const off = await send('PATCH', `/api/library/${series.id}/seasons/${seasonOne?.id ?? ''}`, {
      monitored: false,
    });
    expect(off.status).toBe(200);
    const detail = off.body as LibraryTitleDetail;
    expect(detail.seasons[1]?.monitored).toBe(false);
    expect(detail.episodes.filter((e) => e.seasonNumber === 1).every((e) => !e.monitored)).toBe(
      true,
    );
    expect(detail.episodes.find((e) => e.seasonNumber === 2)?.monitored).toBe(true);
    // Nothing out is monitored now.
    expect(detail.status).toBe('missing');

    const special = series.episodes[0];
    const on = await send('PATCH', `/api/library/${series.id}/episodes/${special?.id ?? ''}`, {
      monitored: true,
    });
    expect((on.body as LibraryTitleDetail).episodes[0]?.monitored).toBe(true);
  });

  it("answers 404 for a season or episode that isn't the series'", async () => {
    const { send, added, database } = await start();
    const series = await added();
    const film = database.titles.create({
      mediaType: 'film',
      title: 'Heat',
      externalIds: { tmdb: '949' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    });
    const season = series.seasons[0]?.id ?? '';
    const episode = series.episodes[0]?.id ?? '';
    const unknown = '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a90';
    for (const url of [
      `/api/library/${film.id}/seasons/${season}`,
      `/api/library/${series.id}/seasons/${unknown}`,
      `/api/library/${film.id}/episodes/${episode}`,
      `/api/library/${series.id}/episodes/${unknown}`,
    ]) {
      expect((await send('PATCH', url, { monitored: true })).status).toBe(404);
    }
  });
});

describe('an anime in the library', () => {
  const addAnime = async (send: (m: string, u: string, p?: object) => Promise<{ body: unknown }>) =>
    (await send('POST', '/api/library', { mediaType: 'anime', externalIds: { anilist: '182255' } }))
      .body as LibraryTitleDetail;

  it('monitors a season and its episodes, or one episode, by the same routes', async () => {
    const { send } = await start();
    const anime = await addAnime(send);
    // The sequel is season 2, numbered after its prequel's three episodes.
    const [season] = anime.seasons;
    expect(season?.seasonNumber).toBe(2);
    const off = await send('PATCH', `/api/library/${anime.id}/seasons/${season?.id ?? ''}`, {
      monitored: false,
    });
    expect(off.status).toBe(200);
    const detail = off.body as LibraryTitleDetail;
    expect(detail.mediaType).toBe('anime');
    expect(detail.seasons[0]?.monitored).toBe(false);
    expect(detail.episodes.map((e) => [e.seasonNumber, e.absoluteNumber, e.monitored])).toEqual([
      [2, 4, false],
      [2, 5, false],
    ]);
    expect(detail.status).toBe('missing');

    const fifth = detail.episodes[1]?.id ?? '';
    const on = await send('PATCH', `/api/library/${anime.id}/episodes/${fifth}`, {
      monitored: true,
    });
    expect(on.status).toBe(200);
    const after = on.body as LibraryTitleDetail;
    expect(after.episodes.map((e) => [e.absoluteNumber, e.monitored])).toEqual([
      [4, false],
      [5, true],
    ]);
    // Undated episodes count as out from the anime's release date, as the anime kind has it.
    expect(after.status).toBe('wanted');
    expect(after).toEqual((await send('GET', `/api/library/${anime.id}`)).body);
  });

  it('answers 404 for a season or episode of another title', async () => {
    const { send, added } = await start();
    const anime = await addAnime(send);
    const series = await added();
    for (const url of [
      `/api/library/${anime.id}/seasons/${series.seasons[1]?.id ?? ''}`,
      `/api/library/${anime.id}/episodes/${series.episodes[1]?.id ?? ''}`,
      `/api/library/${series.id}/seasons/${anime.seasons[0]?.id ?? ''}`,
    ]) {
      expect((await send('PATCH', url, { monitored: true })).status).toBe(404);
    }
  });
});

describe('refreshing seasons and episodes', () => {
  it('adds new episodes, keeps choices and files, and drops what TMDB dropped', async () => {
    const { database, metadata, added } = await start();
    const series = await added();
    const [special, first, second] = series.episodes.map(({ id }) => id);
    database.seasons.setMonitored(must(series.seasons[2]).id, false);
    database.files.create({
      titleId: series.id,
      episodeIds: [must(second)],
      path: join(tmpdir(), 'Severance - S01E02.mkv'),
      sizeBytes: 1,
    });
    const now = children();
    // TMDB drops the special and 1x2, renames 1x1, and adds 2x2.
    now.episodes = [
      { seasonNumber: 1, episodeNumber: 1, title: 'Good News', airDate: '2022-02-18' },
      { seasonNumber: 2, episodeNumber: 1, airDate: '2099-01-17' },
      { seasonNumber: 2, episodeNumber: 2, airDate: '2099-01-24' },
    ];
    now.seasons = now.seasons.slice(1);
    metadata.entries = [{ title: severance, children: now }];

    await refreshSeasons(database, metadata, must(database.titles.get(series.id)));

    const episodes = database.episodes.listByTitle(series.id);
    expect(episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.title, e.monitored])).toEqual([
      [1, 1, 'Good News', true],
      // Kept for its file.
      [1, 2, 'Half Loop', true],
      [2, 1, undefined, true],
      // Follows its season, which was turned off.
      [2, 2, undefined, false],
    ]);
    expect(episodes[0]?.id).toBe(first);
    expect(database.episodes.get(must(special))).toBeUndefined();
    expect(database.seasons.listByTitle(series.id).map((s) => s.seasonNumber)).toEqual([1, 2]);
  });

  it('runs as a job for every series', async () => {
    const { context, database, metadata, added } = await start();
    const series = await added();
    const now = children();
    now.episodes.push({ seasonNumber: 2, episodeNumber: 2 });
    metadata.entries = [{ title: severance, children: now }];
    context?.jobs.runNow('series.refresh');
    await vi.waitFor(() => {
      expect(database.episodes.listByTitle(series.id)).toHaveLength(5);
    });
  });
});

describe('the server date', () => {
  it('is written as an ISO date', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
