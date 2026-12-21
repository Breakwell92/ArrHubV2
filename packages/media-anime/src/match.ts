import type {
  Episode,
  FileEntry,
  ImportFile,
  LibraryItem,
  ParsedRelease,
  ReleaseMatch,
} from '@arrhub/contracts';
import { findReleaseEpisodes, matchSeriesTitle, selectEpisodeFiles } from '@arrhub/media-series';
import { animeReleaseParser } from '@arrhub/parser';
import { placeEpisodes } from './mapping/mapping.js';
import type { AnimeMapping, MappedAnime } from './mapping/mapping.js';

type Numbers = Pick<
  ParsedRelease,
  'airDate' | 'seasons' | 'episodes' | 'absoluteEpisodes' | 'complete'
>;

/**
 * A release's numbers as the series lookup reads them, for an anime stored with its AniList entry's
 * episodes at TVDB's seasons and numbers, and absolute numbers that carry on from its prequels:
 * - `S2 - 33` and `2nd Season - 05`: absolute numbers when they are known, else numbers within
 *   that season, else the entry's own numbers placed by the mapping. A season the anime doesn't
 *   hold stays, so the lookup turns it down.
 * - `- 05` alone: an absolute number, else a number within the anime's only season, else the
 *   entry's own number placed by the mapping. Without the mapping that is the simple offset.
 * - no numbers: every episode for a complete batch, or the one episode of a film.
 *
 * `mapped` is the community mapping's place for the anime's AniList entry, when there is one.
 */
export function animeNumbers<T extends Numbers>(
  release: T,
  episodes: readonly Episode[],
  mapped?: MappedAnime,
): T {
  const { airDate, seasons, absoluteEpisodes } = release;
  if (airDate !== undefined) return release;
  const held = [...new Set(episodes.map((episode) => episode.seasonNumber))].sort((a, b) => a - b);
  const known = (number: number) => episodes.some((episode) => episode.absoluteNumber === number);
  const inSeason = (season: number, number: number) =>
    episodes.some((episode) => episode.seasonNumber === season && episode.episodeNumber === number);
  const withinSeason = (season: number): T => ({
    ...release,
    seasons: [season],
    episodes: absoluteEpisodes,
    absoluteEpisodes: [],
  });
  const [season] = seasons;

  if (absoluteEpisodes.length > 0 && release.episodes.length === 0) {
    if (season !== undefined && seasons.length === 1) {
      if (!held.includes(season)) return release;
      if (absoluteEpisodes.every(known)) return { ...release, seasons: [] };
      if (absoluteEpisodes.every((number) => inSeason(season, number))) return withinSeason(season);
      return ownNumbers(release, episodes, mapped, season) ?? withinSeason(season);
    }
    if (seasons.length > 0 || absoluteEpisodes.every(known)) return release;
    const [only] = held;
    if (only !== undefined && held.length === 1) {
      if (absoluteEpisodes.every((number) => inSeason(only, number))) return withinSeason(only);
    }
    return ownNumbers(release, episodes, mapped) ?? release;
  }

  if (seasons.length === 0 && release.episodes.length === 0 && absoluteEpisodes.length === 0) {
    const [single] = episodes;
    if (single !== undefined && episodes.length === 1) {
      return { ...release, seasons: [single.seasonNumber], episodes: [single.episodeNumber] };
    }
    if (release.complete) return { ...release, seasons: held };
  }
  return release;
}

/**
 * The release's numbers read as the AniList entry's own, as a group numbering a split cour from 1
 * does, placed by the mapping. Undefined unless each is a stored episode, in `season` if given.
 */
function ownNumbers<T extends Numbers>(
  release: T,
  episodes: readonly Episode[],
  mapped: MappedAnime | undefined,
  season?: number,
): T | undefined {
  if (!mapped) return undefined;
  const numbers = release.absoluteEpisodes;
  // Only where they sit at TVDB is needed, which the episodes before the entry don't change.
  const places = placeEpisodes(mapped, numbers, 0);
  const found = numbers.map((number) => {
    const place = places.get(number);
    return episodes.find(
      (episode) =>
        place !== undefined &&
        episode.seasonNumber === place.seasonNumber &&
        episode.episodeNumber === place.episodeNumber &&
        (season === undefined || episode.seasonNumber === season),
    );
  });
  if (!found.every((episode) => episode !== undefined)) return undefined;
  const absolute = found.map((episode) => episode.absoluteNumber);
  if (absolute.every((number) => number !== undefined)) {
    return { ...release, seasons: [], episodes: [], absoluteEpisodes: absolute };
  }
  const [first] = found;
  if (first === undefined || found.some((episode) => episode.seasonNumber !== first.seasonNumber)) {
    return undefined;
  }
  return {
    ...release,
    seasons: [first.seasonNumber],
    episodes: found.map((episode) => episode.episodeNumber),
    absoluteEpisodes: [],
  };
}

const ordinal = (number: number) => {
  const tens = number % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][number % 10] ?? 'th');
  return `${String(number)}${suffix}`;
};

/**
 * The release's titles, and for one season also the ways AniList names a sequel entry, since the
 * parser takes the season out of the title: `Title 2nd Season`, `Title Season 2`, `Title S2`.
 */
const withSeason = (release: ParsedRelease): ParsedRelease => {
  const [season] = release.seasons;
  const titles = [release.title, ...release.alternativeTitles].filter((name) => name !== undefined);
  if (season === undefined || season < 2 || release.seasons.length > 1) return release;
  const named = titles.flatMap((title) => [
    `${title} ${ordinal(season)} Season`,
    `${title} Season ${String(season)}`,
    `${title} S${String(season)}`,
    `${title} ${String(season)}`,
  ]);
  return { ...release, alternativeTitles: [...release.alternativeTitles, ...named] };
};

/** The community mapping's place for the library anime, by its AniList id. */
const mappedFor = (item: LibraryItem, mapping: AnimeMapping | undefined) =>
  mapping?.forAniList(item.title.externalIds.anilist);

/**
 * A release is for the anime when it names it, by any of its AniList titles, and holds episodes
 * the library knows, read with the community mapping when there is one. A batch matches each
 * episode it holds. Reasons name only what the release says.
 */
export function matchAnimeRelease(
  release: ParsedRelease,
  item: LibraryItem,
  mapping?: AnimeMapping,
): ReleaseMatch {
  if (matchSeriesTitle(withSeason(release), item) !== undefined) {
    // The reason names the titles as the release gives them.
    const reason = matchSeriesTitle(release, item) ?? 'a different title';
    return { matches: false, reason };
  }
  if (release.special === 'movie' && item.episodes.length > 1) {
    return { matches: false, reason: 'a film, not an episode' };
  }
  const numbers = animeNumbers(release, item.episodes, mappedFor(item, mapping));
  const lookup = findReleaseEpisodes(numbers, item.episodes);
  return lookup.found
    ? { matches: true, episodes: lookup.episodes }
    : { matches: false, reason: lookup.reason };
}

/** Each video that names episodes of the anime, read with the anime parser and its numbering. */
export const selectAnimeFiles = (
  files: readonly FileEntry[],
  item: LibraryItem,
  mapping?: AnimeMapping,
): ImportFile[] => {
  const mapped = mappedFor(item, mapping);
  return selectEpisodeFiles(files, item, {
    parse: (name) => animeNumbers(animeReleaseParser.parse(name), item.episodes, mapped),
  });
};
