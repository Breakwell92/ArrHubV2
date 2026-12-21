import { metadataRoutes, PluginError } from '@arrhub/contracts';
import type {
  LibraryTitleDetail,
  MetadataChildren,
  MetadataResult,
  MetadataTitle,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import library from '../library/index.js';
import search from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const dune: MetadataTitle = {
  mediaType: 'film',
  title: 'Dune',
  year: 2021,
  overview: 'A noble family becomes embroiled in a war.',
  externalIds: { tmdb: '438631' },
  alternativeTitles: [],
  posterUrl: 'https://image.tmdb.org/t/p/w500/d5NXSklXo0qyIYkgV94XAgMIckC.jpg',
};
const duneOld: MetadataTitle = {
  mediaType: 'film',
  title: 'Dune',
  year: 1984,
  externalIds: { tmdb: '841' },
  alternativeTitles: [],
};
const duneTwo: MetadataTitle = {
  mediaType: 'film',
  title: 'Dune: Part Two',
  year: 2024,
  externalIds: { tmdb: '693134' },
  alternativeTitles: [],
};
const prophecy: MetadataTitle = {
  mediaType: 'series',
  title: 'Dune: Prophecy',
  year: 2024,
  externalIds: { tmdb: '90228' },
  alternativeTitles: [],
};
const duneAnime: MetadataTitle = {
  mediaType: 'anime',
  title: 'Dune Girl',
  externalIds: { anilist: '1' },
  alternativeTitles: [],
  posterUrl: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1-a.jpg',
};
const episodes: MetadataChildren = {
  kind: 'episodes',
  seasons: [{ seasonNumber: 1 }],
  episodes: [{ seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1 }],
};

const start = async ({ tmdb = true, anilistFails = false } = {}) => {
  const tmdbFake = new FakeMetadataProvider({
    entries: [
      { title: duneTwo },
      { title: duneOld },
      { title: dune },
      { title: prophecy, children: episodes },
    ],
  });
  const anilistFake = new FakeMetadataProvider({
    id: 'anilist',
    entries: [{ title: duneAnime, children: episodes }],
  });
  if (anilistFails) anilistFake.fail('search', new PluginError('unreachable', 'AniList is down'));
  const features: Record<string, Feature> = {
    library,
    'metadata-search': search,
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
  const get = async (url: string) => {
    const response = await server.app.inject({ method: 'GET', url, headers: asAdmin });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  const find = async (query: string, mediaType?: string) => {
    const params = new URLSearchParams({ query, ...(mediaType && { mediaType }) });
    const response = await get(`/api/metadata/search?${params.toString()}`);
    expect(response.status).toBe(200);
    return metadataRoutes.search.responses[200].parse(response.body).results;
  };
  const add = async (payload: object) => {
    const response = await server.app.inject({
      method: 'POST',
      url: '/api/library',
      headers: asAdmin,
      payload,
    });
    expect(response.statusCode).toBe(201);
    return response.json<LibraryTitleDetail>();
  };
  const searches = (fake: FakeMetadataProvider) =>
    fake.calls.filter(({ method }) => method === 'search').map(({ args }) => args[0]);
  return { ...server, tmdbFake, anilistFake, get, find, add, searches };
};

const label = ({ title, year }: MetadataResult) =>
  year === undefined ? title : `${title} ${String(year)}`;

describe('GET /api/metadata/search', () => {
  it('searches every media type at once, exact titles first, then each provider in turn', async () => {
    const { find, tmdbFake, anilistFake, searches } = await start();
    const results = await find('dune');
    expect(results.map(label)).toEqual([
      'Dune 1984',
      'Dune 2021',
      'Dune: Part Two 2024',
      'Dune: Prophecy 2024',
      'Dune Girl',
    ]);
    expect(searches(tmdbFake)).toEqual([
      { mediaType: 'film', text: 'dune' },
      { mediaType: 'series', text: 'dune' },
    ]);
    expect(searches(anilistFake)).toEqual([{ mediaType: 'anime', text: 'dune' }]);
    expect(results[1]).toEqual({
      mediaType: 'film',
      title: 'Dune',
      year: 2021,
      overview: 'A noble family becomes embroiled in a war.',
      externalIds: { tmdb: '438631' },
      posterUrl: expect.stringMatching(/^\/api\/images\/[\w-]+$/) as unknown,
    });
    expect(results[4]?.posterUrl).toMatch(/^\/api\/images\/[\w-]+$/);
  });

  it('puts the year asked for first, and asks the providers without it', async () => {
    const { find, tmdbFake, searches } = await start();
    const results = await find('Dune (2021)');
    expect(results.map(label).slice(0, 3)).toEqual([
      'Dune 2021',
      'Dune 1984',
      'Dune: Part Two 2024',
    ]);
    expect(searches(tmdbFake)[0]).toEqual({ mediaType: 'film', text: 'Dune' });
  });

  it('searches only the media type asked for', async () => {
    const { find, tmdbFake, anilistFake, searches } = await start();
    expect((await find('dune', 'anime')).map(label)).toEqual(['Dune Girl']);
    expect(searches(tmdbFake)).toEqual([]);
    expect(searches(anilistFake)).toHaveLength(1);
  });

  it('gives each title its library state, as Discover does', async () => {
    const { find, add } = await start();
    const added = await add({ mediaType: 'film', externalIds: { tmdb: '438631' } });
    await add({ mediaType: 'film', externalIds: { tmdb: '841' }, monitored: false });
    const results = await find('dune', 'film');
    const byId = (id: string) => results.find(({ externalIds }) => externalIds.tmdb === id);
    expect(byId('438631')?.library).toEqual({ titleId: added.id, status: 'wanted' });
    expect(byId('841')?.library?.status).toBe('missing');
    expect(byId('693134')?.library).toBeUndefined();
  });

  it('finds nothing for a query shorter than 2 letters, without asking', async () => {
    const { find, tmdbFake, searches } = await start();
    expect(await find(' d ')).toEqual([]);
    expect(searches(tmdbFake)).toEqual([]);
  });

  it('leaves out a provider without a key, and says so once', async () => {
    const { find, lines } = await start({ tmdb: false });
    await find('dune');
    expect((await find('dune')).map(label)).toEqual(['Dune Girl']);
    const warnings = lines.filter((line) => line.includes('no results from this provider'));
    // Once for films and once for series.
    expect(warnings).toHaveLength(2);
    expect(warnings.join('')).toContain('There is no TMDB key');
  });

  it('leaves out a provider that fails', async () => {
    const { find } = await start({ anilistFails: true });
    expect((await find('dune')).map(label)).toHaveLength(4);
  });

  it('answers 502 only when every provider asked failed', async () => {
    const { get } = await start({ anilistFails: true });
    expect((await get('/api/metadata/search?query=dune&mediaType=anime')).status).toBe(502);
    expect((await get('/api/metadata/search?query=dune&mediaType=film')).status).toBe(200);
  });

  it('answers 502 when no provider could search', async () => {
    const { get } = await start({ tmdb: false, anilistFails: true });
    expect((await get('/api/metadata/search?query=dune')).status).toBe(502);
  });
});
