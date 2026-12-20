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
  offset: number;
}

/**
 * A simple AniList-to-TVDB offset: each TV or ONA prequel is a season before this one, and its
 * episodes come first in absolute numbering. Films, OVAs and specials are passed through without
 * counting. When a prequel's episode count is unknown, AniList's own numbering is used: season 1
 * from episode 1. A full mapping comes in phase 2.
 */
export async function animeNumbering(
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
  return {
    kind: 'episodes',
    seasons: [{ seasonNumber: numbering.seasonNumber }],
    episodes: [
      {
        seasonNumber: numbering.seasonNumber,
        episodeNumber: 1,
        absoluteNumber: numbering.offset + 1,
        ...(found.releaseDate !== undefined && { airDate: found.releaseDate }),
      },
    ],
  };
}

/** AniList's one season moved to the numbering's season, with absolute numbers after the offset. */
export const placed = (children: AnimeEpisodes, numbering: AnimeNumbering): AnimeEpisodes => ({
  kind: 'episodes',
  seasons: children.seasons.map((season) => ({
    ...season,
    seasonNumber: numbering.seasonNumber,
  })),
  episodes: children.episodes.map((episode) => ({
    ...episode,
    seasonNumber: numbering.seasonNumber,
    absoluteNumber: numbering.offset + (episode.absoluteNumber ?? episode.episodeNumber),
  })),
});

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
  return { ...series, mediaType: 'anime', externalIds: { ...ids, ...found.externalIds } };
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
