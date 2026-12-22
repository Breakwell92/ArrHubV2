import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MetadataChildrenSchema, MetadataTitleSchema, PluginError } from '@arrhub/contracts';
import type { DiscoverRequest } from '@arrhub/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResponseCache } from './client.js';
import { TmdbMetadataProvider } from './provider.js';

// The fixtures are TMDB's documented examples, trimmed. See the README.
const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, '../fixtures', `${name}.json`), 'utf8'),
  ) as Record<string, unknown>;

const token = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl';

/**
 * TMDB as a table of answers, by path, or by path and `append_to_response`. Anything else is a 404,
 * as TMDB answers it. A function answers with a status of its own.
 */
const fakeTmdb = (answers: Record<string, unknown>, imageUrl?: string) => {
  const requests: URL[] = [];
  const fetch = vi.fn((url: URL) => {
    requests.push(url);
    const path = url.pathname.replace(/^\/3/, '');
    const append = url.searchParams.get('append_to_response');
    const answer = (append && answers[`${path}?${append}`]) ?? answers[path];
    if (typeof answer === 'number') return Promise.resolve(Response.json({}, { status: answer }));
    if (answer === undefined) {
      return Promise.resolve(Response.json({ status_code: 34 }, { status: 404 }));
    }
    return Promise.resolve(Response.json(answer));
  });
  const provider = new TmdbMetadataProvider({
    credential: token,
    fetch: fetch as unknown as typeof globalThis.fetch,
    ...(imageUrl !== undefined && { imageUrl }),
  });
  const paths = () => requests.map((url) => url.pathname.replace(/^\/3/, ''));
  return { provider, requests, paths };
};

const starWars = {
  ...fixture('movie-11'),
  // Assembled: the docs have no appended example, and their alternative titles are Fight Club's.
  alternative_titles: fixture('movie-550-alternative-titles'),
};
const gameOfThrones = {
  ...fixture('tv-1399'),
  alternative_titles: fixture('tv-1399-alternative-titles'),
  external_ids: fixture('tv-1399-external-ids'),
};

describe('search', () => {
  it('finds films, best match first', async () => {
    const { provider, requests } = fakeTmdb({ '/search/movie': fixture('search-movie') });
    const titles = await provider.search({ mediaType: 'film', text: ' Fight Club ', year: 1999 });
    expect(titles.map(({ title, year }) => [title, year])).toEqual([
      ['Fight Club', 1999],
      ['Zombie Fight Club', 2014],
      ['Florence Fight Club', 2015],
    ]);
    expect(titles[0]).toEqual(
      MetadataTitleSchema.parse({
        mediaType: 'film',
        title: 'Fight Club',
        year: 1999,
        releaseDate: '1999-10-15',
        originalLanguage: 'en',
        overview: titles[0]?.overview,
        externalIds: { tmdb: '550' },
        alternativeTitles: [],
        posterUrl: 'https://image.tmdb.org/t/p/w500/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',
        backdropUrl: 'https://image.tmdb.org/t/p/w1280/hZkgoQYus5vegHoetLkCJzb17zJ.jpg',
      }),
    );
    expect(titles[1]).toMatchObject({ originalTitle: '屍城', originalLanguage: 'zh' });
    expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toEqual({
      query: 'Fight Club',
      include_adult: 'false',
      year: '1999',
      language: 'en-US',
    });
  });

  it('finds series by the year they started', async () => {
    const { provider, requests } = fakeTmdb({ '/search/tv': fixture('search-tv') });
    const titles = await provider.search({ mediaType: 'series', text: 'Breaking Bad', year: 2008 });
    expect(titles).toMatchObject([
      { mediaType: 'series', title: 'Breaking Bad', externalIds: { tmdb: '1396' } },
    ]);
    expect(requests[0]?.searchParams.get('first_air_date_year')).toBe('2008');
  });

  it('has nothing for anime or an empty query', async () => {
    const { provider, requests } = fakeTmdb({});
    await expect(provider.search({ mediaType: 'anime', text: 'Frieren' })).resolves.toEqual([]);
    await expect(provider.search({ mediaType: 'film', text: '  ' })).resolves.toEqual([]);
    expect(requests).toEqual([]);
  });
});

describe('get', () => {
  it('gets a film by its TMDB id, with its alternative titles', async () => {
    const { provider, requests } = fakeTmdb({ '/movie/11': starWars });
    const film = await provider.get({ mediaType: 'film', source: 'tmdb', id: '11' });
    expect(film).toEqual(
      MetadataTitleSchema.parse({
        mediaType: 'film',
        title: 'Star Wars',
        year: 1977,
        releaseDate: '1977-05-25',
        runtimeMinutes: 121,
        originalLanguage: 'en',
        overview: film?.overview,
        externalIds: { tmdb: '11', imdb: 'tt0076759' },
        alternativeTitles: film?.alternativeTitles,
        posterUrl: 'https://image.tmdb.org/t/p/w500/6FfCtAuVAW8XJjZ7eWeLibRLWTw.jpg',
        backdropUrl: 'https://image.tmdb.org/t/p/w1280/2w4xG178RpB4MDAIfTkqAuSJzec.jpg',
      }),
    );
    expect(film?.alternativeTitles).toContain('Borilački klub');
    expect(film?.overview).toMatch(/^Princess Leia/);
    expect(requests[0]?.searchParams.get('append_to_response')).toBe('alternative_titles');
  });

  it('builds image addresses from the configured image address', async () => {
    const { provider } = fakeTmdb({ '/movie/11': starWars }, 'http://127.0.0.1:5001/t/p');
    const film = await provider.get({ mediaType: 'film', source: 'tmdb', id: '11' });
    expect(film?.posterUrl).toBe('http://127.0.0.1:5001/t/p/w500/6FfCtAuVAW8XJjZ7eWeLibRLWTw.jpg');
  });

  it('gets a series, with its runtime and other ids', async () => {
    const { provider } = fakeTmdb({ '/tv/1399': gameOfThrones });
    const series = await provider.get({ mediaType: 'series', source: 'tmdb', id: '1399' });
    expect(series).toMatchObject({
      mediaType: 'series',
      title: 'Game of Thrones',
      year: 2011,
      runtimeMinutes: 60,
      originalLanguage: 'en',
      episodeCount: 73,
      externalIds: { tmdb: '1399', imdb: 'tt0944947', tvdb: '121361' },
    });
    expect(series?.alternativeTitles).toContain('El Juego de Tronos');
    expect(series?.alternativeTitles).not.toContain('Game of Thrones');
  });

  it('looks up an IMDb id first', async () => {
    const found = fixture('find-by-imdb');
    const [scream] = found.movie_results as Record<string, unknown>[];
    const { provider, paths, requests } = fakeTmdb({
      '/find/tt17663992': found,
      // The docs have no details for this film, so the find result stands in for them.
      '/movie/934433': scream,
    });
    const film = await provider.get({ mediaType: 'film', source: 'imdb', id: 'tt17663992' });
    expect(film).toMatchObject({ title: 'Scream VI', externalIds: { tmdb: '934433' } });
    expect(paths()).toEqual(['/find/tt17663992', '/movie/934433']);
    expect(requests[0]?.searchParams.get('external_source')).toBe('imdb_id');
  });

  it('looks up a TVDB id for a series only', async () => {
    const { provider, requests } = fakeTmdb({ '/find/121361': fixture('find-by-imdb') });
    // The example has no series in it.
    await expect(
      provider.get({ mediaType: 'series', source: 'tvdb', id: '121361' }),
    ).resolves.toBeUndefined();
    expect(requests[0]?.searchParams.get('external_source')).toBe('tvdb_id');
    await expect(
      provider.get({ mediaType: 'film', source: 'tvdb', id: '121361' }),
    ).resolves.toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it('has nothing for a missing title, or an id it cannot use', async () => {
    const { provider, requests } = fakeTmdb({});
    await expect(
      provider.get({ mediaType: 'film', source: 'tmdb', id: '1' }),
    ).resolves.toBeUndefined();
    expect(requests).toHaveLength(1);
    for (const id of ['abc', '11/../../account', '0']) {
      await expect(
        provider.get({ mediaType: 'film', source: 'tmdb', id }),
      ).resolves.toBeUndefined();
    }
    await expect(
      provider.get({ mediaType: 'film', source: 'anilist', id: '1' }),
    ).resolves.toBeUndefined();
    await expect(
      provider.get({ mediaType: 'anime', source: 'tmdb', id: '1' }),
    ).resolves.toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it('passes on other failures', async () => {
    const { provider } = fakeTmdb({ '/movie/11': 401 });
    await expect(provider.get({ mediaType: 'film', source: 'tmdb', id: '11' })).rejects.toThrow(
      PluginError,
    );
  });
});

describe('getChildren', () => {
  const seasons = fixture('tv-1399').seasons as Record<string, unknown>[];
  const seasonOne = fixture('tv-1399-season-1');

  it('gets the seasons and their episodes', async () => {
    const { provider, requests } = fakeTmdb({
      '/tv/1399': { ...gameOfThrones, seasons: seasons.filter((s) => s.season_number === 1) },
      '/tv/1399?season/1': { ...gameOfThrones, 'season/1': seasonOne },
    });
    const children = await provider.getChildren({
      mediaType: 'series',
      source: 'tmdb',
      id: '1399',
    });
    expect(MetadataChildrenSchema.parse(children)).toEqual(children);
    expect(children).toMatchObject({
      kind: 'episodes',
      seasons: [{ seasonNumber: 1, name: 'Season 1', airDate: '2011-04-17' }],
    });
    if (children?.kind !== 'episodes') throw new Error('expected episodes');
    expect(children.episodes).toHaveLength(10);
    expect(children.episodes[0]).toMatchObject({
      seasonNumber: 1,
      episodeNumber: 1,
      title: 'Winter Is Coming',
      airDate: '2011-04-17',
      runtimeMinutes: 62,
    });
    expect(requests.map((url) => url.searchParams.get('append_to_response'))).toEqual([
      'alternative_titles,external_ids',
      'season/1',
    ]);
  });

  it('asks for 20 seasons at a time', async () => {
    const many = Array.from({ length: 25 }, (_, number) => ({
      season_number: number,
      name: `Season ${String(number)}`,
      episode_count: 0,
    }));
    const { provider, requests } = fakeTmdb({ '/tv/1399': { ...gameOfThrones, seasons: many } });
    const children = await provider.getChildren({
      mediaType: 'series',
      source: 'tmdb',
      id: '1399',
    });
    expect(children).toMatchObject({ kind: 'episodes', episodes: [] });
    const appended = requests.map((url) => url.searchParams.get('append_to_response')?.split(','));
    expect(appended.map((list) => list?.length)).toEqual([2, 20, 5]);
    expect(appended[2]?.[0]).toBe('season/20');
  });

  it('fails when TMDB leaves out a season that has episodes', async () => {
    const { provider } = fakeTmdb({
      '/tv/1399': { ...gameOfThrones, seasons: seasons.slice(1, 3) },
      '/tv/1399?season/1,season/2': { ...gameOfThrones, 'season/1': seasonOne },
    });
    await expect(
      provider.getChildren({ mediaType: 'series', source: 'tmdb', id: '1399' }),
    ).rejects.toMatchObject({ kind: 'bad_response', message: 'TMDB left out season 2' });
  });

  it('has nothing for a film or a missing series', async () => {
    const { provider, requests } = fakeTmdb({});
    await expect(
      provider.getChildren({ mediaType: 'film', source: 'tmdb', id: '11' }),
    ).resolves.toBeUndefined();
    expect(requests).toEqual([]);
    await expect(
      provider.getChildren({ mediaType: 'series', source: 'tmdb', id: '1' }),
    ).resolves.toBeUndefined();
  });
});

describe('discover', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00Z'), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const filmLists = {
    '/trending/movie/week': fixture('trending-movie'),
    '/movie/popular': fixture('movie-popular'),
    '/movie/upcoming': fixture('movie-upcoming'),
  };
  const request = (library: DiscoverRequest['library'], mediaType: 'film' | 'series' = 'film') => ({
    mediaType,
    library,
  });

  it('builds film rows, starting with the library', async () => {
    const { provider } = fakeTmdb({
      ...filmLists,
      // The docs' example of film recommendations is empty, so the popular list stands in.
      '/movie/11/recommendations': fixture('movie-popular'),
    });
    const rows = await provider.discover(
      request([{ title: 'Star Wars', externalIds: { tmdb: '11' } }]),
    );
    const popular = [
      'Ant-Man and the Wasp: Quantumania',
      'The Super Mario Bros. Movie',
      'Shazam! Fury of the Gods',
    ];
    expect(rows.map((row) => [row.kind, row.titles.map(({ title }) => title)])).toEqual([
      ['because_you_have', popular],
      ['trending', ['Scream VI', 'Ghosted', 'The Super Mario Bros. Movie']],
      ['popular', popular],
      ['upcoming', ['Evil Dead Rise', "The Pope's Exorcist", 'Winnie the Pooh: Blood and Honey']],
    ]);
    expect(rows[0]).toMatchObject({ because: 'Star Wars' });
  });

  it('builds series rows, finding a TVDB id first', async () => {
    const [breakingBad] = fixture('search-tv').results as unknown[];
    const { provider, requests } = fakeTmdb({
      '/find/81189': { movie_results: [], tv_results: [breakingBad] },
      '/tv/1396/recommendations': fixture('tv-recommendations'),
      '/trending/tv/week': fixture('trending-tv'),
      '/tv/popular': fixture('tv-popular'),
      '/discover/tv': fixture('discover-tv'),
    });
    const rows = await provider.discover(
      request([{ title: 'Breaking Bad', externalIds: { tvdb: '81189' } }], 'series'),
    );
    expect(rows.map((row) => row.kind).slice(0, 5)).toEqual([
      'because_you_have',
      'trending',
      'popular',
      'upcoming',
      'genre',
    ]);
    expect(rows[0]?.titles[1]).toMatchObject({ title: 'The Walking Dead' });
    const upcoming = requests.find((url) => url.searchParams.has('first_air_date.gte'));
    expect(upcoming?.searchParams.get('first_air_date.gte')).toBe('2026-12-20');
    expect(upcoming?.searchParams.get('sort_by')).toBe('popularity.desc');
  });

  it('picks three library titles a day', async () => {
    const library = ['1', '2', '3', '4', '5'].map((id) => ({
      title: `Film ${id}`,
      externalIds: { tmdb: id },
    }));
    const { provider } = fakeTmdb({
      ...filmLists,
      ...Object.fromEntries(
        library.map(({ externalIds }) => [
          `/movie/${externalIds.tmdb}/recommendations`,
          fixture('movie-popular'),
        ]),
      ),
    });
    const because = async () =>
      (await provider.discover(request(library)))
        .flatMap((row) => (row.kind === 'because_you_have' ? [row.because] : []))
        .sort();
    const today = await because();
    expect(today).toHaveLength(3);
    expect(await because()).toEqual(today);
    const days = new Set([today.join()]);
    for (let day = 1; day <= 5; day++) {
      vi.setSystemTime(new Date(`2026-12-2${String(day)}T12:00:00Z`));
      days.add((await because()).join());
    }
    expect(days.size).toBeGreaterThan(1);
  });

  it('leaves out adult titles, titles with no poster, and empty rows', async () => {
    const trending = fixture('trending-movie');
    const [first, second, third] = trending.results as Record<string, unknown>[];
    const { provider } = fakeTmdb({
      '/trending/movie/week': {
        results: [{ ...first, adult: true }, { ...second, poster_path: null }, third],
      },
      '/movie/popular': { results: [] },
    });
    const rows = await provider.discover(
      request([{ title: 'Unknown to TMDB', externalIds: { tmdb: '999' } }]),
    );
    expect(rows).toEqual([
      {
        kind: 'trending',
        titles: [expect.objectContaining({ title: 'The Super Mario Bros. Movie' })],
      },
    ]);
  });

  it('fails only when every row fails', async () => {
    const { provider } = fakeTmdb({ '/trending/movie/week': 401, '/movie/popular': 401 });
    await expect(provider.discover(request([]))).rejects.toMatchObject({ kind: 'auth' });
  });

  it('ends with the most popular in each genre', async () => {
    const { provider, requests } = fakeTmdb({
      ...filmLists,
      '/discover/movie': fixture('movie-popular'),
    });
    const rows = await provider.discover(request([]));
    const genres = rows.flatMap((row) => (row.kind === 'genre' ? [row.genre] : []));
    expect(genres).toHaveLength(19);
    expect(genres).toEqual(expect.arrayContaining(['Action', 'Fantasy', 'Sci-Fi']));
    expect(rows.slice(0, 3).map((row) => row.kind)).toEqual(['trending', 'popular', 'upcoming']);
    expect(rows.at(-1)?.titles).toHaveLength(3);
    const asked = requests.filter((url) => url.pathname.endsWith('/discover/movie'));
    expect(asked).toHaveLength(19);
    expect(Object.fromEntries(asked[0]?.searchParams ?? [])).toMatchObject({
      with_genres: '28',
      sort_by: 'popularity.desc',
      'vote_count.gte': '100',
      include_adult: 'false',
    });
  });

  it("gives series TMDB's own TV genres", async () => {
    const { provider } = fakeTmdb({ '/discover/tv': fixture('discover-tv') });
    const rows = await provider.discover(request([], 'series'));
    const genres = rows.flatMap((row) => (row.kind === 'genre' ? [row.genre] : []));
    expect(genres).toHaveLength(16);
    expect(genres).toContain('Action & Adventure');
    expect(genres).toContain('Sci-Fi & Fantasy');
  });

  it('stops asking for genres once two have failed', async () => {
    const { provider, paths } = fakeTmdb({ ...filmLists, '/discover/movie': 429 });
    const rows = await provider.discover(request([]));
    expect(rows.map((row) => row.kind)).toEqual(['trending', 'popular', 'upcoming']);
    expect(paths().filter((path) => path === '/discover/movie')).toHaveLength(2);
  });

  it('has nothing for anime', async () => {
    const { provider, requests } = fakeTmdb({});
    await expect(provider.discover({ mediaType: 'anime', library: [] })).resolves.toEqual([]);
    expect(requests).toEqual([]);
  });
});

describe('caching', () => {
  it('answers again from the cache', async () => {
    const entries = new Map<string, unknown>();
    const cache: ResponseCache = {
      get: (key) => entries.get(key),
      set: (key, value) => {
        entries.set(key, JSON.parse(JSON.stringify(value)));
      },
    };
    const fetch = vi.fn(() => Promise.resolve(Response.json(starWars)));
    const provider = new TmdbMetadataProvider({
      credential: token,
      cache,
      fetch: fetch,
    });
    const ref = { mediaType: 'film', source: 'tmdb', id: '11' } as const;
    const first = await provider.get(ref);
    expect(await provider.get(ref)).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect([...entries.keys()]).toEqual([
      '/movie/11?append_to_response=alternative_titles&language=en-US',
    ]);
    expect(JSON.stringify([...entries])).not.toContain(token);
    // Only what the provider reads is kept.
    expect(entries.get([...entries.keys()][0] ?? '')).not.toHaveProperty('budget');
  });
});

// Made-up titles and people, in TMDB's shape. No real names or images.
describe('details', () => {
  it('reads a film with its cast and titles like it, in one request', async () => {
    const { provider, requests, paths } = fakeTmdb({
      '/movie/900001?credits,recommendations': fixture('movie-900001-details'),
    });
    const details = await provider.details({ mediaType: 'film', source: 'tmdb', id: '900001' });
    expect(paths()).toEqual(['/movie/900001']);
    expect(requests[0]?.searchParams.get('append_to_response')).toBe('credits,recommendations');
    expect(details).toMatchObject({
      title: {
        mediaType: 'film',
        title: 'The Lantern Keeper',
        year: 2021,
        runtimeMinutes: 118,
        externalIds: { tmdb: '900001', imdb: 'tt9900001' },
        posterUrl: 'https://image.tmdb.org/t/p/w500/lanternPoster1.jpg',
        backdropUrl: 'https://image.tmdb.org/t/p/w1280/lanternBackdrop1.jpg',
      },
      genres: ['Drama', 'Mystery'],
      rating: 7.5,
      characters: [],
    });
    // Billing order, bad entries left out, photos at w185.
    expect(details?.cast).toEqual([
      {
        personId: '910001',
        name: 'Ada Fernwood',
        character: 'Mara Quill',
        photoUrl: 'https://image.tmdb.org/t/p/w185/adaFernwood.jpg',
      },
      { personId: '910002', name: 'Bram Oakley', character: 'The Ferryman' },
    ]);
    // The adult title is left out.
    expect(details?.recommendations.map(({ title }) => title)).toEqual(['Salt and Signal']);
  });

  it("reads a series' cast across every season, with the part they played most", async () => {
    const { provider, requests } = fakeTmdb({
      '/tv/900002?aggregate_credits,recommendations,external_ids': fixture('tv-900002-details'),
    });
    const details = await provider.details({ mediaType: 'series', source: 'tmdb', id: '900002' });
    expect(requests).toHaveLength(1);
    expect(details).toMatchObject({
      title: { mediaType: 'series', title: 'Harbour Lights', externalIds: { tvdb: '990002' } },
      seasonCount: 2,
      rating: 8.1,
      cast: [{ personId: '910001', name: 'Ada Fernwood', character: 'Nell Harper' }],
      recommendations: [{ title: 'Tidewater', mediaType: 'series' }],
    });
  });

  it('caches the answer, and is nothing for anime or a title TMDB lacks', async () => {
    const stored = new Map<string, object>();
    const cache: ResponseCache = {
      get: (key) => stored.get(key),
      set: (key, value) => stored.set(key, value),
    };
    const fetch = vi.fn(() => Promise.resolve(Response.json(fixture('movie-900001-details'))));
    const provider = new TmdbMetadataProvider({
      credential: token,
      cache,
      fetch,
    });
    const ref = { mediaType: 'film', source: 'tmdb', id: '900001' } as const;
    await provider.details(ref);
    await provider.details(ref);
    expect(fetch).toHaveBeenCalledTimes(1);

    const { provider: empty } = fakeTmdb({});
    expect(await empty.details({ mediaType: 'film', source: 'tmdb', id: '1' })).toBeUndefined();
    expect(await empty.details({ mediaType: 'anime', source: 'anilist', id: '1' })).toBeUndefined();
  });
});

describe('person', () => {
  it('lists what they are known for first, then the rest newest first, each title once', async () => {
    const { provider, requests, paths } = fakeTmdb({
      '/person/910001?combined_credits': fixture('person-910001'),
    });
    const person = await provider.person('910001');
    expect(paths()).toEqual(['/person/910001']);
    expect(requests[0]?.searchParams.get('append_to_response')).toBe('combined_credits');
    expect(person).toMatchObject({
      personId: '910001',
      name: 'Ada Fernwood',
      biography: 'A made-up actor for tests, born by the sea.',
      birthday: '1984-06-30',
      department: 'Acting',
      photoUrl: 'https://image.tmdb.org/t/p/w185/adaFernwood.jpg',
    });
    expect(
      person?.credits.map(({ title, role, knownFor }) => [title.title, role, knownFor]),
    ).toEqual([
      ['Harbour Lights', 'Nell Harper', true],
      ['The Lantern Keeper', 'Mara Quill', true],
      ['Her Own Short', 'Director', false],
      ['Early Small Part', 'Girl on the bus', false],
      ['Coming Next', 'Lead', false],
    ]);
    expect(person?.credits[0]?.title.mediaType).toBe('series');
  });

  it('is nothing for an id that is not one, or a person TMDB lacks', async () => {
    const { provider, requests } = fakeTmdb({});
    expect(await provider.person('../movie/1')).toBeUndefined();
    expect(requests).toHaveLength(0);
    expect(await provider.person('42')).toBeUndefined();
  });
});
