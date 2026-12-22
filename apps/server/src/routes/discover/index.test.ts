import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { metadataRoutes, PluginError } from '@arrhub/contracts';
import type {
  DiscoverRequest,
  DiscoverSection,
  LibraryTitle,
  LibraryTitleDetail,
  MetadataChildren,
  MetadataTitle,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Feature } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import library from '../library/index.js';
import discover from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.useRealTimers();
});

const film = (title: string, tmdb: string): MetadataTitle => ({
  mediaType: 'film',
  title,
  year: 2020,
  externalIds: { tmdb },
  alternativeTitles: [],
  posterUrl: `https://image.tmdb.org/t/p/w500/${tmdb}.jpg`,
});
const dune = film('Dune', '438631');
const heat = film('Heat', '949');
const arrival = film('Arrival', '329865');
const severance: MetadataTitle = {
  mediaType: 'series',
  title: 'Severance',
  externalIds: { tmdb: '95396', tvdb: '371980' },
  alternativeTitles: [],
};
const frieren: MetadataTitle = {
  mediaType: 'anime',
  title: 'Frieren',
  year: 2023,
  releaseDate: '2023-09-29',
  externalIds: { anilist: '154587' },
  alternativeTitles: [],
  posterUrl: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587-a.jpg',
};
const seriesEpisodes: MetadataChildren = {
  kind: 'episodes',
  seasons: [{ seasonNumber: 1 }],
  episodes: [{ seasonNumber: 1, episodeNumber: 1, airDate: '2022-02-18' }],
};
const animeEpisodes: MetadataChildren = {
  kind: 'episodes',
  seasons: [{ seasonNumber: 1 }],
  episodes: [{ seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1 }],
};

const start = async ({ tmdb = true, anilistFails = false } = {}) => {
  const tmdbFake = new FakeMetadataProvider({
    entries: [{ title: dune }, { title: heat }, { title: severance, children: seriesEpisodes }],
    rows: [
      { kind: 'trending', titles: [dune, heat, severance] },
      { kind: 'popular', titles: [heat] },
      { kind: 'because_you_have', because: 'Arrival', titles: [dune] },
    ],
  });
  const anilistFake = new FakeMetadataProvider({
    id: 'anilist',
    entries: [{ title: frieren, children: animeEpisodes }],
    rows: [{ kind: 'trending', titles: [frieren] }],
  });
  if (anilistFails) anilistFake.fail('discover', new PluginError('unreachable', 'AniList is down'));
  const features: Record<string, Feature> = {
    discover,
    library,
    'metadata-anilist': ({ registry }) => {
      registry.metadata.register(anilistFake);
    },
  };
  if (tmdb) {
    features['metadata-tmdb'] = ({ registry }) => {
      registry.metadata.register(tmdbFake);
    };
  }
  const server = await createTestApp({ features });
  cleanups.push(() => server.app.close());
  const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await server.app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  const rows = async () => {
    const response = await send('GET', '/api/discover');
    expect(response.status).toBe(200);
    return metadataRoutes.discover.responses[200].parse(response.body).rows;
  };
  const add = async (payload: object) => {
    const response = await send('POST', '/api/library', payload);
    expect(response.status).toBe(201);
    return response.body as LibraryTitleDetail;
  };
  const listed = async () => (await send('GET', '/api/library')).body as { items: LibraryTitle[] };
  const discoverCalls = (fake: FakeMetadataProvider) =>
    fake.calls.filter(({ method }) => method === 'discover').length;
  return { ...server, tmdbFake, anilistFake, send, rows, add, listed, discoverCalls };
};

const row = (rows: DiscoverSection[], kind: DiscoverSection['kind']) =>
  rows.find((section) => section.kind === kind);
const item = (rows: DiscoverSection[], kind: DiscoverSection['kind'], name: string) =>
  row(rows, kind)?.items.find((result) => result.title === name);

describe('GET /api/discover', () => {
  it('gives one row of each kind across films, series and anime, as the contract says', async () => {
    const { rows } = await start();
    const found = await rows();
    expect(found.map((section) => section.kind)).toEqual(['trending', 'popular']);
    // Taken in turn from each media type.
    expect(row(found, 'trending')?.items.map((result) => result.title)).toEqual([
      'Dune',
      'Severance',
      'Frieren',
      'Heat',
    ]);
    expect(item(found, 'trending', 'Dune')).toEqual({
      mediaType: 'film',
      title: 'Dune',
      year: 2020,
      externalIds: { tmdb: '438631' },
      posterUrl: expect.stringMatching(/^\/api\/images\/[\w-]+$/) as unknown,
    });
    // No library row was asked for, so "Because you have Arrival" names no title of ours.
    expect(row(found, 'because_you_have')).toBeUndefined();
  });

  it('ends with one row for each genre, by name, shared by the providers that have it', async () => {
    const { rows, tmdbFake, anilistFake } = await start();
    tmdbFake.rows.unshift(
      { kind: 'genre', genre: 'Fantasy', titles: [{ ...dune, overview: 'Sand.' }, heat] },
      { kind: 'genre', genre: 'Action', titles: [heat, severance] },
    );
    anilistFake.rows.push({ kind: 'genre', genre: 'Fantasy', titles: [frieren] });
    const found = await rows();
    expect(found.map((section) => section.kind)).toEqual(['trending', 'popular', 'genre', 'genre']);
    const genres = found.flatMap((section) => (section.kind === 'genre' ? [section] : []));
    expect(genres.map(({ genre, items }) => [genre, items.map(({ title }) => title)])).toEqual([
      ['Action', ['Heat', 'Severance']],
      ['Fantasy', ['Dune', 'Frieren', 'Heat']],
    ]);
    expect(genres[1]?.items[0]).not.toHaveProperty('overview');
  });

  it('gives each title its library state, fresh on every request', async () => {
    const { rows, add, database, listed, tmdbFake, discoverCalls } = await start();
    const added = await add({ mediaType: 'film', externalIds: { tmdb: '438631' } });
    await add({ mediaType: 'film', externalIds: { tmdb: '949' }, monitored: false });

    let found = await rows();
    expect(item(found, 'trending', 'Dune')?.library).toEqual({
      titleId: added.id,
      status: 'wanted',
    });
    expect(item(found, 'trending', 'Heat')?.library?.status).toBe('missing');
    expect(item(found, 'trending', 'Frieren')?.library).toBeUndefined();

    database.files.create({
      titleId: added.id,
      episodeIds: [],
      path: join(tmpdir(), 'Dune.mkv'),
      sizeBytes: 1,
    });
    const calls = discoverCalls(tmdbFake);
    found = await rows();
    expect(item(found, 'trending', 'Dune')?.library?.status).toBe('downloaded');
    expect(discoverCalls(tmdbFake)).toBe(calls);
    // The same as the library says.
    const statuses = Object.fromEntries(
      (await listed()).items.map((title) => [title.title, title.status]),
    );
    expect(statuses).toEqual({ Dune: 'downloaded', Heat: 'missing' });
  });

  it('reports newly added monitored titles as wanted, as the library does', async () => {
    const { rows, add, listed } = await start();
    await add({ mediaType: 'film', externalIds: { tmdb: '438631' } });
    await add({ mediaType: 'series', externalIds: { tmdb: '95396' } });
    await add({ mediaType: 'anime', externalIds: { anilist: '154587' } });
    const found = await rows();
    for (const name of ['Dune', 'Severance', 'Frieren']) {
      expect(item(found, 'trending', name)?.library?.status).toBe('wanted');
    }
    expect((await listed()).items.map((title) => title.status)).toEqual([
      'wanted',
      'wanted',
      'wanted',
    ]);
  });

  it('bases "Because you have" rows on the most recently added titles of each type', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { rows, database, tmdbFake } = await start();
    const titleOf = (metadata: MetadataTitle, at: string) => {
      vi.setSystemTime(new Date(at));
      return database.titles.create({
        mediaType: metadata.mediaType,
        title: metadata.title,
        externalIds: metadata.externalIds,
        alternativeTitles: [],
        monitored: true,
        waitForMatch: false,
      });
    };
    titleOf(film('Old', '1'), '2026-01-01T00:00:00Z');
    const kept = titleOf(arrival, '2026-02-01T00:00:00Z');
    titleOf(film('Two', '2'), '2026-03-01T00:00:00Z');
    titleOf(film('Three', '3'), '2026-04-01T00:00:00Z');

    const found = await rows();
    expect(row(found, 'because_you_have')).toEqual({
      kind: 'because_you_have',
      titleId: kept.id,
      titleName: 'Arrival',
      items: [expect.objectContaining({ title: 'Dune' }) as unknown],
    });
    const asked = tmdbFake.calls
      .filter(({ method }) => method === 'discover')
      .map(({ args }) => args[0] as DiscoverRequest);
    expect(asked.find(({ mediaType }) => mediaType === 'film')?.library).toEqual([
      expect.objectContaining({ title: 'Three' }),
      expect.objectContaining({ title: 'Two' }),
      expect.objectContaining({ title: 'Arrival' }),
    ]);
  });

  it('keeps the rows for 6 hours, and asks again once the library seeds change', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { rows, add, tmdbFake, anilistFake, discoverCalls } = await start();
    await rows();
    await rows();
    expect(discoverCalls(tmdbFake)).toBe(2);
    expect(discoverCalls(anilistFake)).toBe(1);

    await add({ mediaType: 'film', externalIds: { tmdb: '438631' } });
    await rows();
    // Films ask again, about Dune. Series and anime are as they were.
    expect(discoverCalls(tmdbFake)).toBe(3);
    expect(discoverCalls(anilistFake)).toBe(1);

    vi.setSystemTime(Date.now() + 6 * 60 * 60 * 1000 + 1);
    await rows();
    expect(discoverCalls(tmdbFake)).toBe(5);
    expect(discoverCalls(anilistFake)).toBe(2);
  });

  it('leaves out films and series without a TMDB key, and says why', async () => {
    const { rows, send, lines } = await start({ tmdb: false });
    await rows();
    const found = await rows();
    expect(row(found, 'trending')?.items.map((result) => result.title)).toEqual(['Frieren']);
    const { body } = await send('GET', '/api/discover');
    expect(metadataRoutes.discover.responses[200].parse(body).unavailable).toEqual([
      { mediaType: 'film', reason: 'tmdb_key_missing' },
      { mediaType: 'series', reason: 'tmdb_key_missing' },
    ]);
    // It isn't asked, so nothing fails.
    expect(lines.filter((line) => line.includes('Discover has no suggestions'))).toEqual([]);
  });

  it('says when TMDB refused the key', async () => {
    const { send, tmdbFake } = await start();
    tmdbFake.fail('discover', new PluginError('auth', 'TMDB refused the key'));
    const { body } = await send('GET', '/api/discover');
    expect(metadataRoutes.discover.responses[200].parse(body).unavailable).toEqual([
      { mediaType: 'film', reason: 'tmdb_key_refused' },
      { mediaType: 'series', reason: 'tmdb_key_refused' },
    ]);
  });

  it('has nothing unavailable when every provider is set up', async () => {
    const { send } = await start();
    const { body } = await send('GET', '/api/discover');
    expect(metadataRoutes.discover.responses[200].parse(body).unavailable).toEqual([]);
  });

  it('leaves out a provider that fails', async () => {
    const { rows } = await start({ anilistFails: true });
    const found = await rows();
    expect(row(found, 'trending')?.items.map((result) => result.title)).toEqual([
      'Dune',
      'Severance',
      'Heat',
    ]);
  });

  it('answers 502 when no provider could suggest anything', async () => {
    const { send } = await start({ tmdb: false, anilistFails: true });
    expect((await send('GET', '/api/discover')).status).toBe(502);
  });
});
