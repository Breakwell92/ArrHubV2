import {
  canDescribeGames,
  canReadCache,
  MetadataGameSchema,
  MetadataTitleSchema,
} from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { cacheTtl, IgdbMetadataProvider } from './provider.js';
import {
  credentials,
  failureOf,
  fakeClock,
  fakeServices,
  fixture,
  memoryCache,
} from './testing/fakes.js';
import type { Sent } from './testing/fakes.js';

const providerFor = (answer: (request: Sent) => string | number | object) => {
  const services = fakeServices(answer);
  const { cache, entries, ttls } = memoryCache();
  const provider = new IgdbMetadataProvider({
    ...credentials,
    fetch: services.fetch,
    clock: fakeClock().clock,
    cache,
  });
  return { provider, entries, ttls, ...services };
};

const game = (id: string) => ({ mediaType: 'game', source: 'igdb', id }) as const;
const cover = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1wyy.jpg';

describe('search', () => {
  it('finds main games, leaving out adult ones and any without a name', async () => {
    const { provider, igdbRequests } = providerFor(() => 'games-search-witcher');
    const titles = await provider.search({ mediaType: 'game', text: ' The  Witcher 3 ' });
    expect(titles.map((title) => title.title)).toEqual([
      'The Witcher 3: Wild Hunt',
      'The Witcher 3: Wild Hunt - Blood and Wine',
    ]);
    expect(titles[0]).toEqual(
      MetadataTitleSchema.parse({
        mediaType: 'game',
        title: 'The Witcher 3: Wild Hunt',
        year: 2015,
        releaseDate: '2015-05-19',
        overview: 'RPG and sequel to The Witcher 2 (2011). Hand-made fixture, not a recording.',
        externalIds: { igdb: '1942' },
        alternativeTitles: [],
        posterUrl: cover,
      }),
    );
    const sent = igdbRequests[0];
    expect(sent?.url).toBe('https://api.igdb.com/v4/games');
    expect(sent?.body).toMatch(/^search "The Witcher 3"; fields .*name.*; limit 20;$/);
    expect(sent?.body).toContain('where version_parent = null;');
  });

  it('finds games whose date format or region is numbered 0', async () => {
    const { provider } = providerFor(() => [
      {
        id: 9,
        name: 'Dated Game',
        release_dates: [
          {
            id: 1,
            date: 1_431_993_600,
            release_region: { id: 0, region: 'europe' },
            date_format: { id: 0, format: 'YYYYMMMMDD' },
          },
        ],
      },
    ]);
    const titles = await provider.search({ mediaType: 'game', text: 'Dated Game' });
    expect(titles.map(({ title }) => title)).toEqual(['Dated Game']);
    expect((await provider.game(game('9')))?.releaseDates).toEqual([
      { region: 'europe', precision: 'day', date: '2015-05-19', year: 2015, month: 5 },
    ]);
  });

  it('leaves out a release date it cannot read, and keeps the game', async () => {
    const { provider } = providerFor(() => [
      {
        id: 9,
        name: 'Dated Game',
        release_dates: [
          { id: 1, m: 13 },
          { id: 2, y: 2015 },
        ],
      },
    ]);
    expect(await provider.search({ mediaType: 'game', text: 'Dated Game' })).toHaveLength(1);
    expect((await provider.game(game('9')))?.releaseDates.map(({ year }) => year)).toHaveLength(1);
  });

  it('limits to the year, in UTC', async () => {
    const { provider, igdbRequests } = providerFor(() => []);
    await provider.search({ mediaType: 'game', text: 'Witcher', year: 2015 });
    expect(igdbRequests[0]?.body).toContain(
      'where version_parent = null & first_release_date >= 1420070400 & first_release_date < 1451606400;',
    );
  });

  it('keeps quotes and backslashes out of the query', async () => {
    const { provider, igdbRequests } = providerFor(() => []);
    await provider.search({ mediaType: 'game', text: 'a"; fields *; \\ b\n' });
    expect(igdbRequests[0]?.body).toMatch(/^search "a ; fields \*; b"; fields /);
  });

  it('answers nothing for other media types, or no text, without asking', async () => {
    const { provider, igdbRequests, tokenRequests } = providerFor(() => []);
    await expect(provider.search({ mediaType: 'film', text: 'Witcher' })).resolves.toEqual([]);
    await expect(provider.search({ mediaType: 'game', text: ' "" ' })).resolves.toEqual([]);
    expect(igdbRequests).toHaveLength(0);
    expect(tokenRequests).toHaveLength(0);
  });

  it('caches by query', async () => {
    const { provider, igdbRequests, entries } = providerFor(() => 'games-search-witcher');
    await provider.search({ mediaType: 'game', text: 'Witcher' });
    await provider.search({ mediaType: 'game', text: 'Witcher' });
    expect(igdbRequests).toHaveLength(1);
    expect([...entries.keys()][0]).toMatch(/^games:search "Witcher";/);
  });
});

describe('get and game', () => {
  it('gets a game by IGDB id, with its cover and alternative names', async () => {
    const { provider, igdbRequests } = providerFor(() => 'games-1942');
    const title = await provider.get(game('1942'));
    expect(title).toMatchObject({
      mediaType: 'game',
      title: 'The Witcher 3: Wild Hunt',
      year: 2015,
      externalIds: { igdb: '1942' },
      alternativeTitles: ['Wiedźmin 3: Dziki Gon', 'TW3'],
      posterUrl: cover,
    });
    expect(igdbRequests[0]?.body).toMatch(/^fields .*; where id = 1942; limit 1;$/);
  });

  it('gives platforms, and release dates per platform and region, earliest first', async () => {
    const { provider } = providerFor(() => 'games-1942');
    expect(canDescribeGames(provider)).toBe(true);
    const found = await provider.game(game('1942'));
    expect(MetadataGameSchema.parse(found)).toEqual(found);
    expect(found?.platforms.map(({ providerId, platform }) => [providerId, platform])).toEqual([
      ['6', 'windows'],
      ['48', 'ps4'],
      ['49', 'xbox_one'],
      ['130', 'switch'],
      ['167', 'ps5'],
      ['169', 'xbox_series'],
      ['34', 'android'],
    ]);
    expect(found?.platforms[0]).toEqual({
      providerId: '6',
      platform: 'windows',
      name: 'PC (Microsoft Windows)',
      abbreviation: 'PC',
    });
    expect(
      found?.releaseDates.map((release) => [
        release.platform?.platform,
        release.region,
        release.precision,
        release.date ?? release.human,
      ]),
    ).toEqual([
      ['windows', 'north_america', 'day', '2015-05-19'],
      // Only the deprecated region number.
      ['ps4', 'europe', 'day', '2015-05-19'],
      ['switch', 'japan', 'month', 'Oct 2019'],
      ['xbox_series', 'worldwide', 'day', '2020-12-16'],
      ['android', 'korea', 'quarter', 'Q3 2026'],
      // A region number past those IGDB documents.
      ['ps5', 'other', 'unknown', 'TBD'],
    ]);
    expect(found?.releaseDates[2]).toMatchObject({ year: 2019, month: 10 });
    expect(found?.releaseDates[4]).toEqual(
      expect.objectContaining({ year: 2026, precision: 'quarter', quarter: 3 }),
    );
    expect(found?.releaseDates[4]).not.toHaveProperty('month');
    expect(found?.releaseDates[5]).not.toHaveProperty('year');
  });

  it('shares one cached answer between get and game', async () => {
    const { provider, igdbRequests } = providerFor(() => 'games-1942');
    await provider.get(game('1942'));
    await provider.game(game('1942'));
    expect(igdbRequests).toHaveLength(1);
  });

  it('caches each game by its id for a day at most', async () => {
    const { provider, igdbRequests, entries, ttls } = providerFor(() => 'games-1942');
    await provider.get(game('1942'));
    expect([...entries.keys()]).toEqual(['game:1942']);
    expect(ttls.get('game:1942')).toBe(24 * 60 * 60);
    expect(Object.values(cacheTtl).every((seconds) => seconds <= 24 * 60 * 60)).toBe(true);
    await provider.get(game('1942'));
    expect(igdbRequests).toHaveLength(1);
  });

  it('asks again once the cached game has gone', async () => {
    const { provider, igdbRequests, entries } = providerFor(() => 'games-1942');
    await provider.get(game('1942'));
    entries.clear();
    expect(provider.cached(game('1942'))).toBeUndefined();
    await provider.get(game('1942'));
    expect(igdbRequests).toHaveLength(2);
  });

  it('answers nothing for an id IGDB does not have', async () => {
    const { provider } = providerFor(() => []);
    await expect(provider.get(game('999999999'))).resolves.toBeUndefined();
  });

  it('answers nothing for another source or a malformed id, without asking', async () => {
    const { provider, igdbRequests } = providerFor(() => 'games-1942');
    await expect(provider.get({ mediaType: 'game', source: 'tmdb', id: '1942' })).resolves.toBe(
      undefined,
    );
    await expect(provider.get({ mediaType: 'film', source: 'igdb', id: '1942' })).resolves.toBe(
      undefined,
    );
    await expect(provider.get(game('1942; fields *'))).resolves.toBeUndefined();
    await expect(provider.get(game('0'))).resolves.toBeUndefined();
    expect(igdbRequests).toHaveLength(0);
  });

  it('reports a game without a usable name', async () => {
    const { provider } = providerFor(() => [{ id: 5, name: '  ' }]);
    expect((await failureOf(provider.get(game('5')))).kind).toBe('bad_response');
  });

  it('uses the configured image address', async () => {
    const services = fakeServices(() => 'games-1942');
    const provider = new IgdbMetadataProvider({
      ...credentials,
      fetch: services.fetch,
      clock: fakeClock().clock,
      imageUrl: 'http://127.0.0.1:4590/images',
    });
    const title = await provider.get(game('1942'));
    expect(title?.posterUrl).toBe('http://127.0.0.1:4590/images/t_cover_big/co1wyy.jpg');
  });
});

describe('getMany and cached', () => {
  const witcher = () => (fixture('games-1942') as object[])[0] as { id: number; name: string };

  it('asks for the games not cached in one request, and leaves out unknown ones', async () => {
    const { provider, igdbRequests } = providerFor((request) =>
      request.body.includes('where id = 1942;')
        ? 'games-1942'
        : [{ ...witcher(), id: 77, name: 'Moonrise Saga' }],
    );
    await provider.get(game('1942'));
    const titles = await provider.getMany([game('1942'), game('77'), game('5'), game('77')]);
    expect(titles.map(({ title, externalIds }) => [externalIds.igdb, title])).toEqual([
      ['1942', 'The Witcher 3: Wild Hunt'],
      ['77', 'Moonrise Saga'],
    ]);
    expect(igdbRequests).toHaveLength(2);
    expect(igdbRequests[1]?.body).toMatch(/; where id = \(77,5\); limit 2;$/);
    await provider.getMany([game('77')]);
    expect(igdbRequests).toHaveLength(2);
  });

  it('asks nothing for no games, or refs that are not IGDB games', async () => {
    const { provider, igdbRequests } = providerFor(() => []);
    expect(await provider.getMany([])).toEqual([]);
    expect(await provider.getMany([{ mediaType: 'film', source: 'igdb', id: '1' }])).toEqual([]);
    expect(igdbRequests).toHaveLength(0);
  });

  it('gives only what is cached, without asking', async () => {
    const { provider, igdbRequests } = providerFor(() => 'games-1942');
    expect(canReadCache(provider)).toBe(true);
    expect(provider.cached(game('1942'))).toBeUndefined();
    await provider.game(game('1942'));
    expect(provider.cached(game('1942'))?.title).toBe('The Witcher 3: Wild Hunt');
    expect(provider.cached(game('5'))).toBeUndefined();
    expect(igdbRequests).toHaveLength(1);
  });

  it('caches nothing without a cache, and so has nothing cached', async () => {
    const services = fakeServices(() => 'games-1942');
    const provider = new IgdbMetadataProvider({
      ...credentials,
      fetch: services.fetch,
      clock: fakeClock().clock,
    });
    await provider.get(game('1942'));
    expect(provider.cached(game('1942'))).toBeUndefined();
  });
});

describe('the rest of MetadataProvider', () => {
  it('has no children and no Discover rows for games', async () => {
    const { provider, igdbRequests } = providerFor(() => []);
    expect(provider.id).toBe('igdb');
    await expect(provider.getChildren()).resolves.toBeUndefined();
    await expect(provider.discover()).resolves.toEqual([]);
    expect(igdbRequests).toHaveLength(0);
  });
});
