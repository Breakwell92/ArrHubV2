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
  MetadataPerson,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
} from '@arrhub/contracts';
import { AniListClient } from './client.js';
import type { AniListClientOptions } from './client.js';
import { detailedTitle, episodesOf, staffPerson, titlesOf, viewDetails } from './map.js';
import {
  browseLikeQuery,
  browseQuery,
  detailsQuery,
  genresQuery,
  listsQuery,
  recommendationsQuery,
  scheduleQuery,
  searchQuery,
  staffQuery,
  viewQuery,
} from './queries.js';
import type { AniListBrowsed, AniListSchedule } from './schemas.js';
import {
  BrowseLikeSchema,
  BrowseSchema,
  DetailsSchema,
  GenresSchema,
  ListsSchema,
  RecommendationsSchema,
  ScheduleSchema,
  SearchSchema,
  StaffSchema,
  ViewSchema,
} from './schemas.js';

const hour = 60 * 60;
/** How long each kind of answer is cached, in seconds. AniList's terms set no limit. */
export const cacheTtl = {
  search: 24 * hour,
  details: 12 * hour,
  schedule: 12 * hour,
  lists: 6 * hour,
  recommendations: 24 * hour,
  browse: 6 * hour,
  /** The detail and person views, as long as Discover's lists. */
  views: 6 * hour,
};

/** The formats AniList browses by, as the contract names them. */
export type AniListFormat = NonNullable<MetadataTitle['format']>;

/** What a person can ask AniList for, all optional. Every filter must hold. */
export interface AniListBrowseFilter {
  /** Words to match in the name. */
  search?: string;
  /** Anime that AniList's users recommend for this one, by AniList id. */
  likeId?: string;
  genres?: readonly string[];
  tags?: readonly string[];
  formats?: readonly AniListFormat[];
  /** The first and last year to start in, inclusive. */
  yearFrom?: number;
  yearTo?: number;
  season?: 'winter' | 'spring' | 'summer' | 'fall';
  sort?: 'match' | 'popularity' | 'score' | 'trending' | 'newest';
  /** 1 to 50; 20 unless given. */
  limit?: number;
}

/** An anime AniList found, with its genres. */
export interface AniListBrowsedTitle {
  title: MetadataTitle;
  genres: string[];
}

/** Anything that can browse AniList, such as the provider or a fake of it. */
export interface AniListBrowser {
  browse(filter: AniListBrowseFilter, options?: CallOptions): Promise<AniListBrowsedTitle[]>;
}

export const canBrowseAniList = (value: unknown): value is AniListBrowser =>
  typeof value === 'object' &&
  value !== null &&
  'browse' in value &&
  typeof value.browse === 'function';

const aniListFormats: Record<AniListFormat, string[]> = {
  tv: ['TV', 'TV_SHORT'],
  movie: ['MOVIE'],
  ova: ['OVA'],
  ona: ['ONA'],
  special: ['SPECIAL'],
};

const aniListSorts = {
  match: 'SEARCH_MATCH',
  popularity: 'POPULARITY_DESC',
  score: 'SCORE_DESC',
  trending: 'TRENDING_DESC',
  newest: 'START_DATE_DESC',
} as const;

const browsedOf = (items: readonly (AniListBrowsed | null)[]): AniListBrowsedTitle[] =>
  items.flatMap((item) => {
    if (!item) return [];
    const [title] = titlesOf([item]);
    if (!title) return [];
    const genres = (item.genres ?? []).flatMap((genre) => (genre?.trim() ? [genre.trim()] : []));
    return [{ title, genres }];
  });

/** Whether a recommendation meets the filters AniList can't apply to recommendations. */
const fits = (filter: AniListBrowseFilter, { title, genres }: AniListBrowsedTitle) => {
  const lower = (names: readonly string[]) => names.map((name) => name.toLowerCase());
  if (filter.genres?.length) {
    const has = new Set(lower(genres));
    if (!lower(filter.genres).every((genre) => has.has(genre))) return false;
  }
  if (filter.formats?.length && (!title.format || !filter.formats.includes(title.format))) {
    return false;
  }
  if (filter.yearFrom !== undefined && (title.year === undefined || title.year < filter.yearFrom)) {
    return false;
  }
  if (filter.yearTo !== undefined && (title.year === undefined || title.year > filter.yearTo)) {
    return false;
  }
  return true;
};

/** 50 episodes a page, so up to 1,000 episodes get air dates. */
const maxSchedulePages = 20;
/** How many library titles get a "Because you have X" row. */
const becauseRows = 3;
/** A genre's row holds this many anime, and is left out with fewer than the least. */
const genreRowLength = 20;
const genreRowLeast = 5;

const isNotFound = (error: unknown) => error instanceof PluginError && error.kind === 'not_found';

/** Undefined for an anime AniList doesn't have. */
const unlessMissing = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch (error) {
    if (isNotFound(error)) return undefined;
    throw error;
  }
};

const idPattern = /^[1-9]\d{0,9}$/;

/** AniList's id for a reference, when it is one. AniList has no lookup by TMDB, TVDB or AniDB id. */
const aniListId = (ref: MetadataRef) =>
  ref.mediaType === 'anime' && ref.source === 'anilist' && idPattern.test(ref.id)
    ? Number(ref.id)
    : undefined;

const today = () => new Date().toISOString().slice(0, 10);
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

export type AniListOptions = AniListClientOptions;

/** Anime from AniList. It needs no key. */
export class AniListMetadataProvider implements MetadataProvider, MetadataDescriber {
  readonly id = 'anilist';
  readonly #client: AniListClient;

  constructor(options: AniListOptions = {}) {
    this.#client = new AniListClient(options);
  }

  async search(
    query: { mediaType: MediaType; text: string; year?: number },
    options?: CallOptions,
  ): Promise<MetadataTitle[]> {
    const text = query.text.trim();
    if (query.mediaType !== 'anime' || text === '') return [];
    const variables = {
      search: text,
      year: query.year === undefined ? undefined : `${String(query.year)}%`,
    };
    const answer = await this.#client.query(
      'search',
      searchQuery,
      variables,
      SearchSchema,
      cacheTtl.search,
      options,
    );
    return titlesOf(answer.Page.media);
  }

  /**
   * Anime by the filters a person names, such as genres, tags, formats, years and a season, or
   * those AniList's users recommend for one anime (`likeId`), which are then filtered here. Tags
   * and seasons can't filter recommendations, so they are ignored with `likeId`.
   */
  async browse(filter: AniListBrowseFilter, options?: CallOptions): Promise<AniListBrowsedTitle[]> {
    const limit = Math.min(50, Math.max(1, Math.trunc(filter.limit ?? 20)));
    if (filter.likeId !== undefined) {
      if (!idPattern.test(filter.likeId)) return [];
      const answer = await unlessMissing(
        this.#client.query(
          'browse-like',
          browseLikeQuery,
          { id: Number(filter.likeId) },
          BrowseLikeSchema,
          cacheTtl.recommendations,
          options,
        ),
      );
      const nodes = answer?.Media?.recommendations?.nodes ?? [];
      return browsedOf(nodes.map((node) => node?.mediaRecommendation ?? null))
        .filter((item) => fits(filter, item))
        .slice(0, limit);
    }
    const search = filter.search?.trim() || undefined;
    const sort = filter.sort ?? (search ? 'match' : 'popularity');
    // One season of one year, else a range of start dates. FuzzyDateInt is YYYYMMDD, with 0 for
    // a month or day AniList doesn't know, so the bounds sit just outside the years.
    const oneYear =
      filter.yearFrom !== undefined && (filter.yearTo ?? filter.yearFrom) === filter.yearFrom;
    const seasonYear = filter.season !== undefined && oneYear ? filter.yearFrom : undefined;
    const variables = {
      search,
      genres: filter.genres?.length ? filter.genres : undefined,
      tags: filter.tags?.length ? filter.tags : undefined,
      formats: filter.formats?.length
        ? filter.formats.flatMap((format) => aniListFormats[format])
        : undefined,
      season: filter.season?.toUpperCase(),
      seasonYear,
      after:
        seasonYear === undefined && filter.yearFrom !== undefined
          ? filter.yearFrom * 10000 - 1
          : undefined,
      before:
        seasonYear === undefined && filter.yearTo !== undefined
          ? (filter.yearTo + 1) * 10000
          : undefined,
      // SEARCH_MATCH needs words to match.
      sort: [search || sort !== 'match' ? aniListSorts[sort] : aniListSorts.popularity],
      perPage: limit,
    };
    const answer = await this.#client.query(
      'browse',
      browseQuery,
      variables,
      BrowseSchema,
      cacheTtl.browse,
      options,
    );
    return browsedOf(answer.Page.media);
  }

  async get(ref: MetadataRef, options?: CallOptions): Promise<MetadataTitle | undefined> {
    const id = aniListId(ref);
    if (id === undefined) return undefined;
    return this.#details({ id }, options);
  }

  /** By MyAnimeList id, which the contract has no source for yet. */
  async getByMalId(malId: string, options?: CallOptions): Promise<MetadataTitle | undefined> {
    if (!idPattern.test(malId)) return undefined;
    return this.#details({ idMal: Number(malId) }, options);
  }

  /**
   * One season of episodes, numbered as AniList counts them, with air dates where AniList has a
   * schedule. Nothing for a film.
   */
  async getChildren(
    ref: MetadataRef,
    options?: CallOptions,
  ): Promise<MetadataChildren | undefined> {
    const id = aniListId(ref);
    if (id === undefined) return undefined;
    return unlessMissing(
      (async () => {
        const schedule: { episode: number; airingAt: number }[] = [];
        let first: AniListSchedule | undefined;
        for (let page = 1; page <= maxSchedulePages; page++) {
          const media = await this.#schedulePage(id, page, options);
          if (!media) return undefined;
          first ??= media;
          schedule.push(...(media.airingSchedule?.nodes ?? []).flatMap((node) => node ?? []));
          if (!media.airingSchedule?.pageInfo?.hasNextPage) break;
        }
        if (!first || first.format === 'MOVIE') return undefined;
        const episodes = episodesOf(first, schedule);
        const seasons = episodes.length > 0 ? [{ seasonNumber: 1 }] : [];
        return { kind: 'episodes' as const, seasons, episodes };
      })(),
    );
  }

  /**
   * "Because you have X" for up to three library anime, which change each day, then trending,
   * popular and upcoming, which come in one request, then the most popular in each genre, in
   * another. A row that fails is left out, unless they all fail.
   */
  async discover(request: DiscoverRequest, options?: CallOptions): Promise<DiscoverRow[]> {
    if (request.mediaType !== 'anime') return [];
    const day = today();
    const seeds = request.library
      .flatMap(({ title, externalIds }) =>
        externalIds.anilist && idPattern.test(externalIds.anilist)
          ? [{ name: title, id: Number(externalIds.anilist) }]
          : [],
      )
      .map((seed) => ({ seed, order: digest(`${day} anilist:${String(seed.id)}`) }))
      .sort((left, right) => left.order.localeCompare(right.order))
      .slice(0, becauseRows)
      .map(({ seed }) => seed);

    const withPosters = (titles: MetadataTitle[]) =>
      titles.filter((title) => title.posterUrl !== undefined);
    const because = seeds.map(async ({ name, id }): Promise<DiscoverRow[]> => {
      const answer = await this.#client.query(
        'recommendations',
        recommendationsQuery,
        { id },
        RecommendationsSchema,
        cacheTtl.recommendations,
        options,
      );
      const nodes = answer.Media?.recommendations?.nodes ?? [];
      const titles = withPosters(titlesOf(nodes.map((node) => node?.mediaRecommendation ?? null)));
      return [{ kind: 'because_you_have', because: name, titles }];
    });
    const lists = (async (): Promise<DiscoverRow[]> => {
      const answer = await this.#client.query(
        'lists',
        listsQuery,
        {},
        ListsSchema,
        cacheTtl.lists,
        options,
      );
      return (['trending', 'popular', 'upcoming'] as const).map((kind) => ({
        kind,
        titles: withPosters(titlesOf(answer[kind].media)),
      }));
    })();

    // Picked from the most popular anime of all, as a request for each genre would take too long
    // under AniList's rate limit.
    const byGenre = (async (): Promise<DiscoverRow[]> => {
      const answer = await this.#client.query(
        'genres',
        genresQuery,
        {},
        GenresSchema,
        cacheTtl.lists,
        options,
      );
      const rows = new Map<string, MetadataTitle[]>();
      const popular = [answer.first, answer.second, answer.third].flatMap(({ media }) => media);
      for (const { title, genres } of browsedOf(popular)) {
        if (title.posterUrl === undefined) continue;
        for (const genre of new Set(genres)) {
          const titles = rows.get(genre) ?? [];
          if (titles.length < genreRowLength) titles.push(title);
          rows.set(genre, titles);
        }
      }
      return [...rows]
        .filter(([, titles]) => titles.length >= genreRowLeast)
        .map(([genre, titles]) => ({ kind: 'genre', genre, titles }));
    })();

    const settled = await Promise.allSettled([...because, lists, byGenre]);
    options?.signal?.throwIfAborted();
    const found = settled
      .flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
      .filter((row) => row.titles.length > 0);
    const failure = settled.find((result) => result.status === 'rejected');
    if (found.length === 0 && failure) throw failure.reason;
    return found;
  }

  /** An anime for its detail view, with its characters, their voices and recommendations. */
  async details(ref: MetadataRef, options?: CallOptions): Promise<MetadataDetails | undefined> {
    const id = aniListId(ref);
    if (id === undefined) return undefined;
    const answer = await unlessMissing(
      this.#client.query('view', viewQuery, { id }, ViewSchema, cacheTtl.views, options),
    );
    return answer?.Media ? viewDetails(answer.Media) : undefined;
  }

  /** A voice actor or other staff member, by AniList's staff id, with their anime. */
  async person(personId: string, options?: CallOptions): Promise<MetadataPerson | undefined> {
    if (!idPattern.test(personId)) return undefined;
    const answer = await unlessMissing(
      this.#client.query(
        'staff',
        staffQuery,
        { id: Number(personId) },
        StaffSchema,
        cacheTtl.views,
        options,
      ),
    );
    return answer?.Staff ? staffPerson(answer.Staff) : undefined;
  }

  async #details(
    variables: { id: number } | { idMal: number },
    options?: CallOptions,
  ): Promise<MetadataTitle | undefined> {
    return unlessMissing(
      (async () => {
        const answer = await this.#client.query(
          'details',
          detailsQuery,
          variables,
          DetailsSchema,
          cacheTtl.details,
          options,
        );
        return answer.Media ? detailedTitle(answer.Media) : undefined;
      })(),
    );
  }

  async #schedulePage(id: number, page: number, options?: CallOptions) {
    const answer = await this.#client.query(
      'schedule',
      scheduleQuery,
      { id, page },
      ScheduleSchema,
      cacheTtl.schedule,
      options,
    );
    return answer.Media;
  }
}
