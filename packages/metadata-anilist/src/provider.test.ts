import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MetadataChildrenSchema, MetadataTitleSchema, PluginError } from '@arrhub/contracts';
import type { DiscoverRequest } from '@arrhub/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clock } from './client.js';
import { AniListMetadataProvider } from './provider.js';

// Hand-made answers in the shape AniList documents, except docs-*, which are its own examples.
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures', `${name}.json`), 'utf8'));

const clock: Clock = { now: () => 0, sleep: () => Promise.resolve() };

interface Body {
  query: string;
  variables: Record<string, unknown>;
}

/**
 * AniList as a function from the request to an answer: a fixture name, a status, or the parsed
 * JSON. Undefined is AniList's 404.
 */
const fakeAniList = (answer: (body: Body) => string | number | object | undefined) => {
  const bodies: Body[] = [];
  const fetch = vi.fn((_url: string, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string) as Body;
    bodies.push(body);
    const result = answer(body);
    if (typeof result === 'number') return Promise.resolve(Response.json({}, { status: result }));
    if (result === undefined) {
      return Promise.resolve(Response.json(fixture('media-not-found'), { status: 404 }));
    }
    return Promise.resolve(Response.json(typeof result === 'string' ? fixture(result) : result));
  });
  const provider = new AniListMetadataProvider({
    fetch: fetch as unknown as typeof globalThis.fetch,
    clock,
  });
  return { provider, bodies, fetch };
};

const anime = (id: string) => ({ mediaType: 'anime', source: 'anilist', id }) as const;

describe('search', () => {
  it('finds anime, best match first, leaving out adult ones', async () => {
    const { provider, bodies } = fakeAniList(() => 'search-frieren');
    const titles = await provider.search({ mediaType: 'anime', text: ' Frieren ', year: 2023 });
    expect(titles.map(({ title, format }) => [title, format])).toEqual([
      ['Frieren: Beyond Journey’s End', 'tv'],
      ['Sousou no Frieren: ●● no Mahou', 'ona'],
    ]);
    expect(bodies[0]?.variables).toEqual({ search: 'Frieren', year: '2023%' });
    expect(bodies[0]?.query).toContain('isAdult: false');
    // Search answers have no studios or relations, which only `get` fills in.
    expect(titles[0]).not.toHaveProperty('studios');
    expect(titles[1]).toEqual(
      MetadataTitleSchema.parse({
        mediaType: 'anime',
        title: 'Sousou no Frieren: ●● no Mahou',
        originalTitle: '葬送のフリーレン ～●●の魔法～',
        year: 2023,
        releaseDate: '2023-10-11',
        runtimeMinutes: 1,
        originalLanguage: 'ja',
        externalIds: { anilist: '170068' },
        alternativeTitles: ['Sousou no Frieren Mini Anime'],
        posterUrl:
          'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx170068-ijY3tCP8KoWP.jpg',
        format: 'ona',
        episodeCount: 12,
      }),
    );
  });

  it('answers only for anime, and asks nothing for empty text', async () => {
    const { provider, fetch } = fakeAniList(() => 'search-frieren');
    await expect(provider.search({ mediaType: 'series', text: 'Frieren' })).resolves.toEqual([]);
    await expect(provider.search({ mediaType: 'anime', text: '  ' })).resolves.toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('get', () => {
  it('gives everything AniList knows of an anime', async () => {
    const { provider, bodies } = fakeAniList(() => 'media-154587');
    const title = await provider.get(anime('154587'));
    expect(bodies[0]?.variables).toEqual({ id: 154587 });
    expect(title).toEqual(
      MetadataTitleSchema.parse({
        mediaType: 'anime',
        title: 'Frieren: Beyond Journey’s End',
        originalTitle: '葬送のフリーレン',
        year: 2023,
        releaseDate: '2023-09-29',
        runtimeMinutes: 24,
        originalLanguage: 'ja',
        // The HTML and the spoiler are gone.
        overview:
          'The adventure is over but life goes on for an elf mage.\n\n(Source: Crunchyroll)',
        externalIds: { anilist: '154587' },
        alternativeTitles: ['Sousou no Frieren', 'Frieren at the Funeral', '葬送的芙莉蓮'],
        posterUrl:
          'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx154587-qQTzQnEJJ3oB.jpg',
        backdropUrl:
          'https://s4.anilist.co/file/anilistcdn/media/anime/banner/154587-ivXNJ23SM1xB.jpg',
        format: 'tv',
        episodeCount: 28,
        studios: ['MADHOUSE'],
        // Only anime prequels and sequels: the contract has no side stories, and the manga is not
        // anime.
        relations: [
          {
            title: 'Frieren: Beyond Journey’s End Season 2',
            externalIds: { anilist: '182255' },
            relation: 'sequel',
          },
        ],
      }),
    );
  });

  it("reads the docs' sparse example", async () => {
    const { provider } = fakeAniList(() => 'docs-media-15125');
    await expect(provider.get(anime('15125'))).resolves.toEqual({
      mediaType: 'anime',
      title: 'Teekyuu',
      originalTitle: 'てーきゅう',
      externalIds: { anilist: '15125' },
      alternativeTitles: [],
      studios: [],
      relations: [],
    });
  });

  it('looks up a MyAnimeList id', async () => {
    const { provider, bodies } = fakeAniList(() => 'media-154587');
    await expect(provider.getByMalId('52991')).resolves.toMatchObject({
      externalIds: { anilist: '154587' },
    });
    expect(bodies[0]?.variables).toEqual({ idMal: 52991 });
    await expect(provider.getByMalId('x')).resolves.toBeUndefined();
  });

  it('is undefined for a missing anime, and for ids it cannot look up', async () => {
    const { provider, fetch } = fakeAniList(() => undefined);
    await expect(provider.get(anime('999999'))).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(provider.get(anime('0'))).resolves.toBeUndefined();
    await expect(provider.get(anime('1; drop'))).resolves.toBeUndefined();
    await expect(provider.get({ mediaType: 'anime', source: 'tvdb', id: '1' })).resolves.toBe(
      undefined,
    );
    await expect(provider.get({ mediaType: 'series', source: 'anilist', id: '1' })).resolves.toBe(
      undefined,
    );
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('passes on other failures', async () => {
    const { provider } = fakeAniList(() => 500);
    await expect(provider.get(anime('1'))).rejects.toBeInstanceOf(PluginError);
  });
});

describe('getChildren', () => {
  it('numbers episodes in one season, with air dates from every page of the schedule', async () => {
    const { provider, bodies } = fakeAniList(({ variables }) =>
      variables.page === 1 ? 'schedule-182255-page-1' : 'schedule-182255-page-2',
    );
    const children = await provider.getChildren(anime('182255'));
    expect(bodies.map(({ variables }) => variables)).toEqual([
      { id: 182255, page: 1 },
      { id: 182255, page: 2 },
    ]);
    expect(MetadataChildrenSchema.parse(children)).toEqual(children);
    expect(children).toMatchObject({ kind: 'episodes', seasons: [{ seasonNumber: 1 }] });
    if (children?.kind !== 'episodes') throw new Error('expected episodes');
    // Still airing, so the count comes from the schedule, which holds episodes yet to air.
    expect(children.episodes.map(({ episodeNumber, airDate }) => [episodeNumber, airDate])).toEqual(
      [
        [1, '2026-01-16'],
        [2, '2026-01-23'],
        [3, '2026-01-30'],
        [4, '2026-02-06'],
        [5, '2026-02-13'],
      ],
    );
    expect(children.episodes[0]).toEqual({
      seasonNumber: 1,
      episodeNumber: 1,
      absoluteNumber: 1,
      airDate: '2026-01-16',
    });
  });

  it('lists every episode of a finished anime with no schedule', async () => {
    const answer = {
      data: { Media: { format: 'TV', episodes: 3, airingSchedule: { nodes: [] } } },
    };
    const { provider } = fakeAniList(() => answer);
    const children = await provider.getChildren(anime('1'));
    expect(children).toEqual({
      kind: 'episodes',
      seasons: [{ seasonNumber: 1 }],
      episodes: [1, 2, 3].map((number) => ({
        seasonNumber: 1,
        episodeNumber: number,
        absoluteNumber: number,
      })),
    });
  });

  it('has nothing for a film or a missing anime', async () => {
    const film = {
      data: { Media: { format: 'MOVIE', episodes: 1, airingSchedule: { nodes: [] } } },
    };
    await expect(fakeAniList(() => film).provider.getChildren(anime('1'))).resolves.toBeUndefined();
    const missing = fakeAniList(() => undefined).provider;
    await expect(missing.getChildren(anime('1'))).resolves.toBeUndefined();
  });
});

describe('discover', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const library = (ids: string[]): DiscoverRequest['library'] =>
    ids.map((id) => ({ title: `Anime ${id}`, externalIds: { anilist: id } }));

  it('gives "Because you have X", then trending, popular and upcoming in one request', async () => {
    const { provider, bodies } = fakeAniList(({ variables }) =>
      variables.id === undefined ? 'lists' : 'recommendations-154587',
    );
    const rows = await provider.discover({
      mediaType: 'anime',
      library: [...library(['154587']), { title: 'No AniList id', externalIds: { tmdb: '1' } }],
    });
    expect(rows.map((row) => [row.kind, row.titles.map(({ title }) => title)])).toEqual([
      // The adult recommendation is left out.
      ['because_you_have', ['Frieren: Beyond Journey’s End Season 2']],
      ['trending', ['Frieren: Beyond Journey’s End Season 2', 'Frieren: Beyond Journey’s End']],
      // The one without a poster is left out, and so is the empty upcoming row.
      ['popular', ['Frieren: Beyond Journey’s End']],
    ]);
    expect(rows[0]).toMatchObject({ because: 'Anime 154587' });
    // Recommendations, these lists, and the genres, which this fake has none of.
    expect(bodies).toHaveLength(3);
  });

  it('ends with a row for each genre that enough popular anime have', async () => {
    const anime = (id: number, genres: (string | null)[], extra: object = {}) => ({
      id,
      format: 'TV',
      isAdult: false,
      title: { romaji: `Anime ${String(id)}`, english: null, native: null },
      coverImage: {
        extraLarge: `https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx${String(id)}-a.jpg`,
      },
      genres,
      ...extra,
    });
    const page = (first: number, genres: string[]) => ({
      media: Array.from({ length: 12 }, (_, index) => anime(first + index, genres)),
    });
    const { provider, bodies } = fakeAniList(({ query }) =>
      query.includes('first: Page')
        ? {
            data: {
              first: page(1, ['Action', 'Fantasy']),
              second: page(101, ['Action']),
              third: {
                media: [
                  ...[201, 202, 203, 204].map((id) => anime(id, ['Mecha', null])),
                  // No cover, so it doesn't count.
                  anime(205, ['Mecha'], { coverImage: null }),
                ],
              },
            },
          }
        : 'lists',
    );
    const rows = await provider.discover({ mediaType: 'anime', library: [] });
    const genres = rows.flatMap((row) => (row.kind === 'genre' ? [row] : []));
    expect(genres.map(({ genre, titles }) => [genre, titles.length])).toEqual([
      ['Action', 20],
      ['Fantasy', 12],
    ]);
    // The most popular first.
    expect(genres[0]?.titles[0]?.title).toBe('Anime 1');
    expect(genres[0]?.titles[12]?.title).toBe('Anime 101');
    expect(rows[0]?.kind).toBe('trending');
    expect(bodies).toHaveLength(2);
  });

  it('picks three library anime, the same ones all day', async () => {
    const seen = () => {
      const { provider, bodies } = fakeAniList(({ variables }) =>
        variables.id === undefined ? 'lists' : 'recommendations-154587',
      );
      return { provider, ids: () => bodies.flatMap(({ variables }) => variables.id ?? []).sort() };
    };
    const ids = ['1', '2', '3', '4', '5', '6'];
    const morning = seen();
    await morning.provider.discover({ mediaType: 'anime', library: library(ids) });
    expect(morning.ids()).toHaveLength(3);
    vi.setSystemTime(new Date('2026-12-20T23:00:00Z'));
    const evening = seen();
    await evening.provider.discover({ mediaType: 'anime', library: library([...ids].reverse()) });
    expect(evening.ids()).toEqual(morning.ids());
  });

  it('leaves out a row that fails, unless they all fail', async () => {
    const some = fakeAniList(({ variables }) => (variables.id === undefined ? 'lists' : 500));
    const rows = await some.provider.discover({ mediaType: 'anime', library: library(['1']) });
    expect(rows.map(({ kind }) => kind)).toEqual(['trending', 'popular']);

    const none = fakeAniList(() => 500);
    await expect(
      none.provider.discover({ mediaType: 'anime', library: library(['1']) }),
    ).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('has nothing for other media types', async () => {
    const { provider, fetch } = fakeAniList(() => 'lists');
    await expect(provider.discover({ mediaType: 'film', library: [] })).resolves.toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('browse', () => {
  const media = (id: number, extra: object = {}) => ({
    id,
    format: 'MOVIE',
    isAdult: false,
    title: { romaji: `Anime ${String(id)}`, english: null, native: null },
    startDate: { year: 1988, month: 7, day: 16 },
    genres: ['Action', 'Sci-Fi', null],
    ...extra,
  });

  it('asks AniList for the filters a person named, and gives each anime with its genres', async () => {
    const { provider, bodies } = fakeAniList(() => ({
      data: { Page: { media: [media(47), media(48, { isAdult: true })] } },
    }));
    const found = await provider.browse({
      genres: ['Sci-Fi'],
      tags: ['Cyberpunk'],
      formats: ['movie', 'tv'],
      yearFrom: 1990,
      yearTo: 1999,
      sort: 'score',
      limit: 5,
    });
    expect(
      found.map(({ title, genres }) => [title.title, title.year, title.format, genres]),
    ).toEqual([['Anime 47', 1988, 'movie', ['Action', 'Sci-Fi']]]);
    expect(bodies[0]?.variables).toEqual({
      genres: ['Sci-Fi'],
      tags: ['Cyberpunk'],
      formats: ['MOVIE', 'TV', 'TV_SHORT'],
      after: 19899999,
      before: 20000000,
      sort: ['SCORE_DESC'],
      perPage: 5,
    });
    expect(bodies[0]?.query).toContain('isAdult: false');
  });

  it('matches names best first, and takes one season of one year', async () => {
    const { provider, bodies } = fakeAniList(() => ({ data: { Page: { media: [media(1)] } } }));
    await provider.browse({ search: ' Akira ', season: 'summer', yearFrom: 1988 });
    expect(bodies[0]?.variables).toEqual({
      search: 'Akira',
      season: 'SUMMER',
      seasonYear: 1988,
      sort: ['SEARCH_MATCH'],
      perPage: 20,
    });
    // Without words to match, the most popular come first.
    await provider.browse({ sort: 'match' });
    expect(bodies[1]?.variables).toMatchObject({ sort: ['POPULARITY_DESC'] });
  });

  it("filters AniList's recommendations for one anime here, as AniList can't", async () => {
    const { provider, bodies } = fakeAniList(() => ({
      data: {
        Media: {
          recommendations: {
            nodes: [
              { mediaRecommendation: media(10) },
              { mediaRecommendation: media(11, { format: 'TV' }) },
              { mediaRecommendation: media(12, { startDate: { year: 2005 } }) },
              { mediaRecommendation: media(13, { genres: ['Drama'] }) },
              { mediaRecommendation: null },
            ],
          },
        },
      },
    }));
    const found = await provider.browse({
      likeId: '47',
      formats: ['movie'],
      genres: ['sci-fi'],
      yearFrom: 1980,
      yearTo: 1999,
    });
    expect(found.map(({ title }) => title.externalIds.anilist)).toEqual(['10']);
    expect(bodies[0]?.variables).toEqual({ id: 47 });
    expect(bodies[0]?.query).toContain('recommendations');
  });

  it('finds nothing like an anime AniList does not have, or an id that is not one', async () => {
    const { provider, fetch } = fakeAniList(() => undefined);
    await expect(provider.browse({ likeId: '999' })).resolves.toEqual([]);
    await expect(provider.browse({ likeId: 'abc' })).resolves.toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

// Made-up anime and people, in AniList's shape. No real names or images.
describe('details', () => {
  it('reads an anime with its characters, their voices and recommendations', async () => {
    const { provider, bodies } = fakeAniList(() => 'view-900010');
    const details = await provider.details(anime('900010'));
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.variables).toEqual({ id: 900010 });
    expect(bodies[0]?.query).toContain('voiceActors(language: JAPANESE');
    expect(details?.title).toMatchObject({
      title: 'The Cloud Traveller',
      overview: 'A made-up anime for tests.\nA girl walks above the clouds.',
      externalIds: { anilist: '900010' },
      backdropUrl: 'https://s4.anilist.co/file/anilistcdn/media/anime/banner/900010-made.jpg',
    });
    expect(details?.genres).toEqual(['Adventure', 'Fantasy']);
    expect(details?.rating).toBe(8.4);
    expect(details?.cast).toEqual([]);
    expect(details?.characters).toEqual([
      {
        name: 'Sora Hanabi',
        role: 'main',
        photoUrl: 'https://s4.anilist.co/file/anilistcdn/character/large/b920001-made.png',
        // The first in each language. An image from elsewhere is left out.
        voiceActors: [
          {
            personId: '930001',
            name: 'Mio Takarada',
            language: 'japanese',
            photoUrl: 'https://s4.anilist.co/file/anilistcdn/staff/large/n930001-made.png',
          },
          { personId: '930002', name: 'Jo Pennant', language: 'english' },
        ],
      },
      { name: 'Old Kite', role: 'supporting', voiceActors: [] },
    ]);
    expect(details?.recommendations.map(({ title }) => title)).toEqual(['Hoshi no Uta']);
  });

  it('is nothing for an anime AniList lacks, or another source', async () => {
    const { provider, bodies } = fakeAniList(() => undefined);
    expect(await provider.details(anime('1'))).toBeUndefined();
    expect(await provider.details({ mediaType: 'film', source: 'tmdb', id: '1' })).toBeUndefined();
    expect(bodies).toHaveLength(1);
  });
});

describe('person', () => {
  it("lists a voice actor's anime, best known first, then newest, each once", async () => {
    const { provider, bodies } = fakeAniList(() => 'staff-930001');
    const person = await provider.person('930001');
    expect(bodies[0]?.variables).toEqual({ id: 930001 });
    expect(person).toMatchObject({
      personId: '930001',
      name: 'Mio Takarada',
      biography: 'A made-up voice actor for tests. Known for Sora Hanabi. Bold',
      birthday: '1995-02-14',
      department: 'Voice Actor',
      photoUrl: 'https://s4.anilist.co/file/anilistcdn/staff/large/n930001-made.png',
    });
    // No manga, no adult anime.
    expect(
      person?.credits.map(({ title, role, knownFor }) => [title.title, role, knownFor]),
    ).toEqual([
      ['The Cloud Traveller', 'Sora Hanabi', true],
      ['Uta Machi', 'Theme Song Performance (OP)', false],
      ['Small Extra', 'Shop Girl, Crowd', false],
    ]);
  });

  it('is nothing for an id that is not one, or someone AniList lacks', async () => {
    const { provider, bodies } = fakeAniList(() => undefined);
    expect(await provider.person('abc')).toBeUndefined();
    expect(bodies).toHaveLength(0);
    expect(await provider.person('5')).toBeUndefined();
  });
});
