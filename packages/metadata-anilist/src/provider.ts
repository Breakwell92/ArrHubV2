import { createHash } from 'node:crypto';
import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  DiscoverRequest,
  DiscoverRow,
  MediaType,
  MetadataChildren,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
} from '@arrhub/contracts';
import { AniListClient } from './client.js';
import type { AniListClientOptions } from './client.js';
import { detailedTitle, episodesOf, titlesOf } from './map.js';
import {
  detailsQuery,
  listsQuery,
  recommendationsQuery,
  scheduleQuery,
  searchQuery,
} from './queries.js';
import type { AniListSchedule } from './schemas.js';
import {
  DetailsSchema,
  ListsSchema,
  RecommendationsSchema,
  ScheduleSchema,
  SearchSchema,
} from './schemas.js';

const hour = 60 * 60;
/** How long each kind of answer is cached, in seconds. AniList's terms set no limit. */
export const cacheTtl = {
  search: 24 * hour,
  details: 12 * hour,
  schedule: 12 * hour,
  lists: 6 * hour,
  recommendations: 24 * hour,
};

/** 50 episodes a page, so up to 1,000 episodes get air dates. */
const maxSchedulePages = 20;
/** How many library titles get a "Because you have X" row. */
const becauseRows = 3;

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
export class AniListMetadataProvider implements MetadataProvider {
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
   * popular and upcoming, which come in one request. A row that fails is left out, unless they
   * all fail.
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

    const settled = await Promise.allSettled([...because, lists]);
    options?.signal?.throwIfAborted();
    const found = settled
      .flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
      .filter((row) => row.titles.length > 0);
    const failure = settled.find((result) => result.status === 'rejected');
    if (found.length === 0 && failure) throw failure.reason;
    return found;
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
