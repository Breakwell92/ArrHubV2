import { createHash } from 'node:crypto';
import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  DiscoverRequest,
  DiscoverRow,
  MediaType,
  MetadataChildren,
  MetadataDescriber,
  MetadataDetails,
  MetadataEpisode,
  MetadataPerson,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
} from '@arrhub/contracts';
import { TmdbClient, defaultImageUrl } from './client.js';
import type { Query, TmdbClientOptions } from './client.js';
import {
  episodesOf,
  movieDetails,
  movieTitle,
  personOf,
  seasonOf,
  titlesOf,
  tvDetails,
  tvTitle,
} from './map.js';
import {
  FindSchema,
  MovieDetailsPageSchema,
  MovieDetailsSchema,
  MoviePageSchema,
  PersonSchema,
  TvDetailsPageSchema,
  TvDetailsSchema,
  TvPageSchema,
  seasonBatchSchema,
} from './schemas.js';

const hour = 60 * 60;
/** How long each kind of answer is cached, in seconds. TMDB's terms allow 6 months at most. */
export const cacheTtl = {
  search: 24 * hour,
  details: 24 * hour,
  lists: 6 * hour,
  find: 7 * 24 * hour,
  /** The detail and person views, as long as Discover's lists. */
  views: 6 * hour,
};

/** TMDB appends at most 20 sub-requests to one. */
const seasonsPerRequest = 20;
/** How many library titles get a "Because you have X" row. */
const becauseRows = 3;

type Kind = 'movie' | 'tv';

/** TMDB's genres, by id, as `/genre/movie/list` and `/genre/tv/list` give them. */
const genres: Record<Kind, readonly (readonly [id: number, name: string])[]> = {
  movie: [
    [28, 'Action'],
    [12, 'Adventure'],
    [16, 'Animation'],
    [35, 'Comedy'],
    [80, 'Crime'],
    [99, 'Documentary'],
    [18, 'Drama'],
    [10751, 'Family'],
    [14, 'Fantasy'],
    [36, 'History'],
    [27, 'Horror'],
    [10402, 'Music'],
    [9648, 'Mystery'],
    [10749, 'Romance'],
    // TMDB says Science Fiction. AniList says Sci-Fi, and they share a row.
    [878, 'Sci-Fi'],
    [53, 'Thriller'],
    [10770, 'TV Movie'],
    [10752, 'War'],
    [37, 'Western'],
  ],
  tv: [
    [10759, 'Action & Adventure'],
    [16, 'Animation'],
    [35, 'Comedy'],
    [80, 'Crime'],
    [99, 'Documentary'],
    [18, 'Drama'],
    [10751, 'Family'],
    [10762, 'Kids'],
    [9648, 'Mystery'],
    [10763, 'News'],
    [10764, 'Reality'],
    [10765, 'Sci-Fi & Fantasy'],
    [10766, 'Soap'],
    [10767, 'Talk'],
    [10768, 'War & Politics'],
    [37, 'Western'],
  ],
};
/** Leaves obscure titles out of a genre's row. */
const genreMinVotes = 100;
/** After this many genres fail, TMDB is down or wants us to stop, so the rest aren't asked for. */
const genreMaxFailures = 2;

/** TMDB numbers films and TV separately. Anime belongs to AniList and TVDB. */
const kindOf = (mediaType: MediaType): Kind | undefined =>
  mediaType === 'film' ? 'movie' : mediaType === 'series' ? 'tv' : undefined;

const isNotFound = (error: unknown) => error instanceof PluginError && error.kind === 'not_found';

/** Undefined for a title TMDB doesn't have. */
const unlessMissing = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
};

/** Today in UTC, as TMDB's dates are. */
const today = () => new Date().toISOString().slice(0, 10);

export interface TmdbOptions extends TmdbClientOptions {
  /** Where TMDB's images are. `https://image.tmdb.org/t/p/` unless given. */
  imageUrl?: string;
}

/** Films and TV series from TMDB. */
export class TmdbMetadataProvider implements MetadataProvider, MetadataDescriber {
  readonly id = 'tmdb';
  readonly #client: TmdbClient;
  readonly #imageUrl: string;

  constructor(options: TmdbOptions) {
    this.#client = new TmdbClient(options);
    this.#imageUrl = (options.imageUrl ?? defaultImageUrl).replace(/\/*$/, '/');
  }

  async search(
    query: { mediaType: MediaType; text: string; year?: number },
    options?: CallOptions,
  ): Promise<MetadataTitle[]> {
    const kind = kindOf(query.mediaType);
    const text = query.text.trim();
    if (!kind || text === '') return [];
    const yearName = kind === 'movie' ? 'year' : 'first_air_date_year';
    const params = { query: text, include_adult: 'false', [yearName]: query.year };
    return this.#list(kind, `/search/${kind}`, params, cacheTtl.search, options);
  }

  async get(ref: MetadataRef, options?: CallOptions): Promise<MetadataTitle | undefined> {
    const kind = kindOf(ref.mediaType);
    if (!kind) return undefined;
    return unlessMissing(
      (async () => {
        const id = await this.#tmdbId(kind, ref, options);
        if (id === undefined) return undefined;
        return kind === 'movie'
          ? movieTitle(await this.#movie(id, options), this.#imageUrl)
          : tvTitle(await this.#tv(id, options), this.#imageUrl);
      })(),
    );
  }

  async getChildren(
    ref: MetadataRef,
    options?: CallOptions,
  ): Promise<MetadataChildren | undefined> {
    if (kindOf(ref.mediaType) !== 'tv') return undefined;
    return unlessMissing(
      (async () => {
        const id = await this.#tmdbId('tv', ref, options);
        if (id === undefined) return undefined;
        const seasons = (await this.#tv(id, options)).seasons ?? [];
        const episodes: MetadataEpisode[] = [];
        for (let start = 0; start < seasons.length; start += seasonsPerRequest) {
          const batch = seasons.slice(start, start + seasonsPerRequest);
          const numbers = batch.map((season) => season.season_number);
          const appended = numbers.map((number) => `season/${String(number)}`);
          const answer = await this.#client.get(
            `/tv/${String(id)}`,
            { append_to_response: appended.join(',') },
            seasonBatchSchema(numbers),
            cacheTtl.details,
            options,
          );
          for (const summary of batch) {
            const season = answer[`season/${String(summary.season_number)}`];
            if (season) episodes.push(...episodesOf(season));
            else if ((summary.episode_count ?? 0) > 0) {
              throw new PluginError(
                'bad_response',
                `TMDB left out season ${String(summary.season_number)}`,
              );
            }
          }
        }
        return { kind: 'episodes' as const, seasons: seasons.map(seasonOf), episodes };
      })(),
    );
  }

  /**
   * "Because you have X" for up to three library titles, which change each day, then trending,
   * popular and upcoming, then the most popular in each genre. A row that fails is left out,
   * unless they all fail.
   */
  async discover(request: DiscoverRequest, options?: CallOptions): Promise<DiscoverRow[]> {
    const kind = kindOf(request.mediaType);
    if (!kind) return [];
    const day = today();
    const seeds = request.library
      .map((title) => ({ title, ref: refOf(request.mediaType, title.externalIds) }))
      .flatMap(({ title, ref }) => (ref ? [{ name: title.title, ref }] : []))
      .map((seed) => ({ seed, order: digest(`${day} ${seed.ref.source}:${seed.ref.id}`) }))
      .sort((left, right) => left.order.localeCompare(right.order))
      .slice(0, becauseRows)
      .map(({ seed }) => seed);

    const list = async (path: string, query: Query = {}) =>
      (await this.#list(kind, path, query, cacheTtl.lists, options)).filter(
        (title) => title.posterUrl !== undefined,
      );
    const upcoming =
      kind === 'movie'
        ? list('/movie/upcoming')
        : // TMDB has no upcoming list for TV, so: new series that start from today.
          list('/discover/tv', {
            'first_air_date.gte': day,
            sort_by: 'popularity.desc',
            include_adult: 'false',
          });
    const rows: Promise<DiscoverRow | undefined>[] = [
      ...seeds.map(async ({ name, ref }) => {
        const id = await this.#tmdbId(kind, ref, options);
        if (id === undefined) return undefined;
        const titles = await list(`/${kind}/${String(id)}/recommendations`);
        return { kind: 'because_you_have' as const, because: name, titles };
      }),
      list(`/trending/${kind}/week`).then((titles) => ({ kind: 'trending' as const, titles })),
      list(`/${kind}/popular`).then((titles) => ({ kind: 'popular' as const, titles })),
      upcoming.then((titles) => ({ kind: 'upcoming' as const, titles })),
    ];

    // One at a time, to stay under TMDB's rate limit.
    const byGenre = async () => {
      const found: DiscoverRow[] = [];
      let failures = 0;
      for (const [id, genre] of genres[kind]) {
        try {
          const titles = await list(`/discover/${kind}`, {
            with_genres: id,
            sort_by: 'popularity.desc',
            'vote_count.gte': genreMinVotes,
            include_adult: 'false',
          });
          if (titles.length > 0) found.push({ kind: 'genre', genre, titles });
        } catch {
          failures += 1;
          if (options?.signal?.aborted || failures >= genreMaxFailures) break;
        }
      }
      return found;
    };

    const [settled, genreRows] = await Promise.all([Promise.allSettled(rows), byGenre()]);
    options?.signal?.throwIfAborted();
    const found = settled.flatMap((result) =>
      result.status === 'fulfilled' && result.value && result.value.titles.length > 0
        ? [result.value]
        : [],
    );
    found.push(...genreRows);
    const failure = settled.find((result) => result.status === 'rejected');
    if (found.length === 0 && failure) throw failure.reason;
    return found;
  }

  /**
   * A film or series for its detail view, with its cast and titles like it, in one request.
   * Display only: none of it may reach a model.
   */
  async details(ref: MetadataRef, options?: CallOptions): Promise<MetadataDetails | undefined> {
    const kind = kindOf(ref.mediaType);
    if (!kind) return undefined;
    return unlessMissing(
      (async () => {
        const id = await this.#tmdbId(kind, ref, options);
        if (id === undefined) return undefined;
        if (kind === 'movie') {
          const movie = await this.#client.get(
            `/movie/${String(id)}`,
            { append_to_response: 'credits,recommendations' },
            MovieDetailsPageSchema,
            cacheTtl.views,
            options,
          );
          return movieDetails(movie, this.#imageUrl);
        }
        // A series' cast across every season is in aggregate_credits.
        const tv = await this.#client.get(
          `/tv/${String(id)}`,
          { append_to_response: 'aggregate_credits,recommendations,external_ids' },
          TvDetailsPageSchema,
          cacheTtl.views,
          options,
        );
        return tvDetails(tv, this.#imageUrl);
      })(),
    );
  }

  /** A person, with their films and series. Display only: none of it may reach a model. */
  async person(personId: string, options?: CallOptions): Promise<MetadataPerson | undefined> {
    if (!/^[1-9]\d{0,9}$/.test(personId)) return undefined;
    return unlessMissing(
      (async () => {
        const person = await this.#client.get(
          `/person/${personId}`,
          { append_to_response: 'combined_credits' },
          PersonSchema,
          cacheTtl.views,
          options,
        );
        return personOf(person, this.#imageUrl);
      })(),
    );
  }

  async #list(
    kind: Kind,
    path: string,
    query: Query,
    ttlSeconds: number,
    options?: CallOptions,
  ): Promise<MetadataTitle[]> {
    if (kind === 'movie') {
      const page = await this.#client.get(path, query, MoviePageSchema, ttlSeconds, options);
      return titlesOf(page.results, (movie) => movieTitle(movie, this.#imageUrl));
    }
    const page = await this.#client.get(path, query, TvPageSchema, ttlSeconds, options);
    return titlesOf(page.results, (tv) => tvTitle(tv, this.#imageUrl));
  }

  #movie(id: number, options?: CallOptions) {
    const query = { append_to_response: 'alternative_titles' };
    return this.#client.get(
      `/movie/${String(id)}`,
      query,
      MovieDetailsSchema,
      cacheTtl.details,
      options,
    );
  }

  #tv(id: number, options?: CallOptions) {
    const query = { append_to_response: 'alternative_titles,external_ids' };
    return this.#client.get(`/tv/${String(id)}`, query, TvDetailsSchema, cacheTtl.details, options);
  }

  /** TMDB's own id, looking up an IMDb or TVDB id. Undefined when it has no match. */
  async #tmdbId(kind: Kind, ref: MetadataRef, options?: CallOptions): Promise<number | undefined> {
    const { source, id } = ref;
    if (source === 'tmdb') return /^[1-9]\d{0,9}$/.test(id) ? Number(id) : undefined;
    const external =
      source === 'imdb' && /^tt\d{1,10}$/.test(id)
        ? 'imdb_id'
        : source === 'tvdb' && kind === 'tv' && /^[1-9]\d{0,9}$/.test(id)
          ? 'tvdb_id'
          : undefined;
    if (!external) return undefined;
    const found = await this.#client.get(
      `/find/${id}`,
      { external_source: external },
      FindSchema,
      cacheTtl.find,
      options,
    );
    const results = kind === 'movie' ? found.movie_results : found.tv_results;
    return results.find((result) => result !== null)?.id;
  }
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** The id a library title can be looked up by at TMDB, best first. */
const refOf = (
  mediaType: MediaType,
  ids: DiscoverRequest['library'][number]['externalIds'],
): MetadataRef | undefined => {
  if (ids.tmdb) return { mediaType, source: 'tmdb', id: ids.tmdb };
  if (ids.imdb) return { mediaType, source: 'imdb', id: ids.imdb };
  if (ids.tvdb && mediaType === 'series') return { mediaType, source: 'tvdb', id: ids.tvdb };
  return undefined;
};
