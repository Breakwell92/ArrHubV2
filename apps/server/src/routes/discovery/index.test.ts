import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoveryRoutes, PluginError } from '@arrhub/contracts';
import type { LibraryTitleDetail, MetadataChildren, MetadataTitle } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import library from '../library/index.js';
import { FakeAniList } from './fakes.js';
import discovery from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const film = (title: string, year: number, tmdb: string): MetadataTitle => ({
  mediaType: 'film',
  title,
  year,
  overview: `The overview of ${title}`,
  externalIds: { tmdb },
  alternativeTitles: [],
  posterUrl: `https://image.tmdb.org/t/p/w500/${tmdb}.jpg`,
});
const heat = film('Heatwave Heist', 1987, '9876543');
const heatTwo = film('Heatwave Heist Two', 1991, '9876544');
const series: MetadataTitle = {
  mediaType: 'series',
  title: 'Heatwave Heist: The Series',
  year: 1993,
  externalIds: { tmdb: '5550001', tvdb: '7770001' },
  alternativeTitles: [],
};
const episodes: MetadataChildren = { kind: 'episodes', seasons: [], episodes: [] };

const anime = (id: string, title: string, year: number, format: MetadataTitle['format']) => ({
  mediaType: 'anime' as const,
  title,
  year,
  format,
  externalIds: { anilist: id },
  alternativeTitles: [],
});

const start = async ({ tmdbFails = false } = {}) => {
  const tmdb = new FakeMetadataProvider({
    entries: [{ title: heat }, { title: heatTwo }, { title: series, children: episodes }],
  });
  if (tmdbFails) tmdb.fail('search', new PluginError('unreachable', 'TMDB is down'));
  const anilist = new FakeAniList([
    { title: anime('47', 'Akira', 1988, 'movie'), genres: ['Action', 'Sci-Fi'] },
    { title: anime('43', 'Ghost in the Shell', 1995, 'movie'), genres: ['Sci-Fi'], likes: ['47'] },
    { title: anime('1', 'Cowboy Bebop', 1998, 'tv'), genres: ['Action'], likes: ['47'] },
  ]);
  const server = await createTestApp({
    features: {
      library,
      discovery,
      'metadata-tmdb': ({ registry }) => {
        registry.metadata.register(tmdb);
      },
      'metadata-anilist': ({ registry }) => {
        registry.metadata.register(anilist);
      },
    },
  });
  cleanups.push(() => server.app.close());
  const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await server.app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>(), raw: response.body };
  };
  const find = async (query: string, mediaType: 'film' | 'series' = 'film') => {
    const answer = await send('POST', '/api/discover/candidates', { query, mediaType });
    expect(answer.status).toBe(200);
    return { ...discoveryRoutes.findCandidates.responses[200].parse(answer.body), raw: answer.raw };
  };
  const add = async (payload: object) => {
    const response = await send('POST', '/api/library', payload);
    expect(response.status).toBe(201);
    return response.body as LibraryTitleDetail;
  };
  return { ...server, tmdb, anilist, send, find, add };
};

describe('POST /api/discover/candidates', () => {
  it('answers handles with the library state, and nothing of what TMDB said', async () => {
    const { find, add, database } = await start();
    const owned = await add({ mediaType: 'film', externalIds: { tmdb: '9876543' } });
    database.files.create({
      titleId: owned.id,
      episodeIds: [],
      path: join(tmpdir(), 'Heat.mkv'),
      sizeBytes: 1,
    });
    const wanted = await add({ mediaType: 'film', externalIds: { tmdb: '9876544' } });
    const { candidates, raw } = await find('heatwave heist');
    expect(candidates).toEqual([
      {
        handle: expect.stringMatching(/^cand_/) as unknown,
        mediaType: 'film',
        state: 'owned',
        titleId: owned.id,
      },
      {
        handle: expect.stringMatching(/^cand_/) as unknown,
        mediaType: 'film',
        state: 'wanted',
        titleId: wanted.id,
      },
    ]);
    for (const leak of [
      'Heatwave',
      'overview',
      '9876543',
      '9876544',
      '1987',
      '1991',
      'image.tmdb',
    ]) {
      expect(raw).not.toContain(leak);
    }
  });

  it('searches one media type, best match first, with a year as typed', async () => {
    const { find, tmdb } = await start();
    const { candidates } = await find('Heatwave Heist 1991');
    expect(candidates).toHaveLength(2);
    expect(
      tmdb.calls.filter(({ method }) => method === 'search').map(({ args }) => args[0]),
    ).toEqual([{ mediaType: 'film', text: 'Heatwave Heist' }]);
    const { candidates: shows } = await find('heatwave', 'series');
    expect(shows).toEqual([
      { handle: expect.stringMatching(/^cand_/) as unknown, mediaType: 'series', state: 'new' },
    ]);
    expect((await find('h')).candidates).toEqual([]);
  });

  it('answers 502 when the provider fails', async () => {
    const { send } = await start({ tmdbFails: true });
    const answer = await send('POST', '/api/discover/candidates', {
      query: 'heat',
      mediaType: 'film',
    });
    expect(answer.status).toBe(502);
    expect(answer.raw).not.toContain('TMDB is down');
  });
});

describe('GET /api/discover/candidates/:handle', () => {
  it('shows the person what a handle stands for, with its state now', async () => {
    const { find, send, add } = await start();
    const [first] = (await find('Heatwave Heist 1987')).candidates;
    if (!first) throw new Error('nothing found');
    const shown = await send('GET', `/api/discover/candidates/${first.handle}`);
    expect(shown.status).toBe(200);
    expect(discoveryRoutes.candidate.responses[200].parse(shown.body)).toEqual({
      handle: first.handle,
      mediaType: 'film',
      state: 'new',
      title: 'Heatwave Heist',
      year: 1987,
      posterUrl: expect.stringMatching(/^\/api\/images\//) as unknown,
      externalIds: { tmdb: '9876543' },
      expiresAt: expect.any(String) as unknown,
    });
    const added = await add({ mediaType: 'film', externalIds: { tmdb: '9876543' } });
    const again = await send('GET', `/api/discover/candidates/${first.handle}`);
    expect(again.body).toMatchObject({ state: 'wanted', titleId: added.id });
  });

  it('answers 404 for a handle it never gave, and 400 for one that is not a handle', async () => {
    const { send } = await start();
    expect((await send('GET', '/api/discover/candidates/cand_AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(
      404,
    );
    expect((await send('GET', '/api/discover/candidates/9876543')).status).toBe(400);
  });
});

describe('GET /api/discover/anime', () => {
  it('finds anime by name and year, with their AniList data and library state', async () => {
    const { send, add, anilist } = await start();
    const added = await add({ mediaType: 'anime', externalIds: { anilist: '47' } });
    const answer = await send(
      'GET',
      '/api/discover/anime?search=akira&yearFrom=1988&yearTo=1988&sort=match',
    );
    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({
      items: [
        {
          anilistId: '47',
          name: 'Akira',
          year: 1988,
          format: 'movie',
          genres: ['Action', 'Sci-Fi'],
          state: 'wanted',
          titleId: added.id,
        },
      ],
    });
    expect(anilist.browsed).toEqual([
      { search: 'akira', yearFrom: 1988, yearTo: 1988, sort: 'match', limit: 20 },
    ]);
  });

  it('browses those like a named anime, by the filters given', async () => {
    const { send, anilist } = await start();
    const answer = await send(
      'GET',
      '/api/discover/anime?like=akira&formats=movie&genres=Sci-Fi&yearFrom=1990&yearTo=1999',
    );
    expect(answer.body).toEqual({
      like: { anilistId: '47', name: 'Akira' },
      items: [
        expect.objectContaining({ anilistId: '43', name: 'Ghost in the Shell', state: 'new' }),
      ],
    });
    expect(anilist.browsed[0]).toMatchObject({
      likeId: '47',
      formats: ['movie'],
      genres: ['Sci-Fi'],
    });
    const none = await send('GET', '/api/discover/anime?like=nothing%20at%20all');
    expect(none.body).toEqual({ items: [] });
  });

  it('answers 502 when AniList fails or cannot browse', async () => {
    const { send, anilist } = await start();
    anilist.fail('search', new PluginError('unreachable', 'AniList is down'));
    expect((await send('GET', '/api/discover/anime?like=akira')).status).toBe(502);

    const plain = await createTestApp({
      features: {
        discovery,
        'metadata-anilist': ({ registry }) => {
          registry.metadata.register(new FakeMetadataProvider({ id: 'anilist' }));
        },
      },
    });
    cleanups.push(() => plain.app.close());
    const answer = await plain.app.inject({
      url: '/api/discover/anime?search=x',
      headers: asAdmin,
    });
    expect(answer.statusCode).toBe(502);
  });
});
