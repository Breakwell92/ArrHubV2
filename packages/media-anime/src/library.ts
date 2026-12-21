import type {
  CallOptions,
  Episode,
  ExternalIds,
  IsoDate,
  LanguagePreference,
  MetadataChildren,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
  Title,
  TitleStatus,
} from '@arrhub/contracts';
import { newSeries, seriesStatus } from '@arrhub/media-series';
import type { NewSeries, SeriesChoices } from '@arrhub/media-series';
import { placeEpisodes } from './mapping/mapping.js';
import type { AnimeMapping, MappedAnime } from './mapping/mapping.js';

export type AnimeEpisodes = Extract<MetadataChildren, { kind: 'episodes' }>;

/** The library default for anime, decided on 20 Dec 2026. Stored now, enforced from phase 2. */
export const animeDefaultLanguage: LanguagePreference = 'english_preferred';

/** Ids that link an anime to other catalogues. AniList itself gives none of them. */
export const linkedIds = ['tvdb', 'tmdb', 'imdb', 'anidb'] as const;

/** Prequels followed at most, to number a sequel. */
const maxPrequels = 10;
/** Formats TVDB counts as seasons of the show. Films, OVAs and specials are not. */
const seasonFormats = new Set<MetadataTitle['format']>(['tv', 'ona']);

export const aniListRef = (id: string): MetadataRef => ({
  mediaType: 'anime',
  source: 'anilist',
  id,
});

/** The anime at AniList. Undefined when there is no AniList id, or AniList doesn't know it. */
export async function lookUpAnime(
  metadata: MetadataProvider,
  ids: Pick<ExternalIds, 'anilist'>,
  options?: CallOptions,
): Promise<MetadataTitle | undefined> {
  if (ids.anilist === undefined) return undefined;
  const found = await metadata.get(aniListRef(ids.anilist), options);
  return found?.mediaType === 'anime' ? found : undefined;
}

/** Where an AniList entry sits in TVDB's numbering: its season, and episodes before it. */
export interface AnimeNumbering {
  seasonNumber: number;
  /** Episodes before the entry in absolute numbering. */
  offset: number;
  /**
   * The community mapping's place for the entry, which then decides each episode's season and
   * number. Absent when there is no mapping yet, or it doesn't have the entry.
   */
  mapped?: MappedAnime;
}

/**
 * A simple AniList-to-TVDB offset: each TV or ONA prequel is a season before this one, and its
 * episodes come first in absolute numbering. Films, OVAs and specials are passed through without
 * counting. When a prequel's episode count is unknown, AniList's own numbering is used: season 1
 * from episode 1.
 */
async function simpleOffset(
  metadata: MetadataProvider,
  found: MetadataTitle,
  options?: CallOptions,
): Promise<AnimeNumbering> {
  const own = { seasonNumber: 1, offset: 0 };
  if (!seasonFormats.has(found.format)) return own;
  const numbering = { ...own };
  const seen = new Set([found.externalIds.anilist]);
  let current = found;
  for (let hop = 0; hop < maxPrequels; hop++) {
    const id = current.relations?.find(
      ({ relation, externalIds }) => relation === 'prequel' && !seen.has(externalIds.anilist),
    )?.externalIds.anilist;
    if (id === undefined) break;
    seen.add(id);
    const prequel = await metadata.get(aniListRef(id), options);
    if (!prequel) break;
    if (seasonFormats.has(prequel.format)) {
      if (prequel.episodeCount === undefined) return own;
      numbering.seasonNumber += 1;
      numbering.offset += prequel.episodeCount;
    }
    current = prequel;
  }
  return numbering;
}

/**
 * Where an AniList entry sits in TVDB's numbering. With the community mapping, its season and
 * episodes are TVDB's as the mapping gives them, which gets split cours and entries spanning
 * several seasons right. Absolute numbers still count the episodes of its prequels, since the
 * mapping doesn't give them, except for an entry the mapping numbers absolutely. Without the
 * mapping, or when it doesn't have the entry, the simple offset is used.
 */
export async function animeNumbering(
  metadata: MetadataProvider,
  found: MetadataTitle,
  options?: CallOptions,
  mapping?: AnimeMapping,
): Promise<AnimeNumbering> {
  const mapped = mapping?.forAniList(found.externalIds.anilist);
  if (mapped?.defaultSeason === 'absolute') {
    return { seasonNumber: 1, offset: mapped.episodeOffset, mapped };
  }
  const simple = await simpleOffset(metadata, found, options);
  return mapped ? { seasonNumber: mapped.defaultSeason, offset: simple.offset, mapped } : simple;
}

/**
 * The anime's episodes from AniList, which gives a count and some air dates but no titles, placed
 * by the numbering. A film has one episode, so it can be searched, matched and imported as the
 * rest are. Undefined when AniList has no episodes for it.
 */
export async function fetchAnimeEpisodes(
  metadata: MetadataProvider,
  found: MetadataTitle,
  numbering: AnimeNumbering,
  options?: CallOptions,
): Promise<AnimeEpisodes | undefined> {
  const id = found.externalIds.anilist;
  if (id === undefined) return undefined;
  const children = await metadata.getChildren(aniListRef(id), options);
  if (children?.kind === 'episodes') return placed(children, numbering);
  if (found.format !== 'movie') return undefined;
  return placed(
    {
      kind: 'episodes',
      seasons: [{ seasonNumber: 1 }],
      episodes: [
        {
          seasonNumber: 1,
          episodeNumber: 1,
          absoluteNumber: 1,
          ...(found.releaseDate !== undefined && { airDate: found.releaseDate }),
        },
      ],
    },
    numbering,
  );
}

/**
 * AniList's one season placed by the numbering: by the mapping, at TVDB's seasons and numbers,
 * else moved to the numbering's season. Absolute numbers come after the offset.
 */
export const placed = (children: AnimeEpisodes, numbering: AnimeNumbering): AnimeEpisodes => {
  const own = (episode: AnimeEpisodes['episodes'][number]) =>
    episode.absoluteNumber ?? episode.episodeNumber;
  const { mapped } = numbering;
  if (mapped) {
    const places = placeEpisodes(mapped, children.episodes.map(own), numbering.offset);
    const episodes = children.episodes.flatMap((episode) => {
      const place = places.get(own(episode));
      return place ? [{ ...episode, ...place }] : [];
    });
    const seasons = [...new Set(episodes.map((episode) => episode.seasonNumber))].sort(
      (a, b) => a - b,
    );
    return {
      kind: 'episodes',
      seasons: seasons.map((seasonNumber) => ({ seasonNumber })),
      episodes,
    };
  }
  return {
    kind: 'episodes',
    seasons: children.seasons.map((season) => ({
      ...season,
      seasonNumber: numbering.seasonNumber,
    })),
    episodes: children.episodes.map((episode) => ({
      ...episode,
      seasonNumber: numbering.seasonNumber,
      absoluteNumber: numbering.offset + own(episode),
    })),
  };
};

/** A new library anime from what AniList says, the ids the person linked, and their choices. */
export function newAnime(
  found: MetadataTitle,
  choices: SeriesChoices,
  linked: Partial<ExternalIds> = {},
): NewSeries {
  const ids = Object.fromEntries(
    linkedIds.flatMap((source) => (linked[source] === undefined ? [] : [[source, linked[source]]])),
  ) as Partial<ExternalIds>;
  const series = newSeries(found, choices);
  return {
    ...series,
    mediaType: 'anime',
    ...(found.format !== undefined && { format: found.format }),
    externalIds: { ...ids, ...found.externalIds },
  };
}

/**
 * As a series' status, except that an episode AniList has no air date for counts as out from the
 * anime's start. AniList only has airing schedules for some anime, mostly recent ones.
 */
export function animeStatus(
  anime: Pick<Title, 'monitored' | 'releaseDate' | 'year'>,
  episodes: readonly Episode[],
  withFiles: ReadonlySet<Episode['id']>,
  today: IsoDate,
): TitleStatus {
  const start =
    anime.releaseDate ?? (anime.year === undefined ? undefined : `${String(anime.year)}-01-01`);
  const dated =
    start === undefined
      ? episodes
      : episodes.map((episode) =>
          episode.airDate === undefined ? { ...episode, airDate: start } : episode,
        );
  return seriesStatus(anime, dated, withFiles, today);
}
