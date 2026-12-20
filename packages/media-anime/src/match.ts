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

type Numbers = Pick<
  ParsedRelease,
  'airDate' | 'seasons' | 'episodes' | 'absoluteEpisodes' | 'complete'
>;

/**
 * A release's numbers as the series lookup reads them, for an anime stored with one season per
 * AniList entry and absolute numbers that carry on from its prequels:
 * - `S2 - 33` and `2nd Season - 05`: absolute numbers when they are known, else numbers within
 *   that season. A season the anime doesn't hold stays, so the lookup turns it down.
 * - `- 05` alone: an absolute number, else a number within the anime's only season. This is the
 *   simple AniList-to-TVDB offset; a full mapping comes in phase 2.
 * - no numbers: every episode for a complete batch, or the one episode of a film.
 */
export function animeNumbers<T extends Numbers>(release: T, episodes: readonly Episode[]): T {
  const { airDate, seasons, absoluteEpisodes } = release;
  if (airDate !== undefined) return release;
  const held = [...new Set(episodes.map((episode) => episode.seasonNumber))].sort((a, b) => a - b);
  const known = (number: number) => episodes.some((episode) => episode.absoluteNumber === number);
  const inSeason = (season: number, number: number) =>
    episodes.some((episode) => episode.seasonNumber === season && episode.episodeNumber === number);
  const [season] = seasons;

  if (absoluteEpisodes.length > 0 && release.episodes.length === 0) {
    if (season !== undefined && seasons.length === 1) {
      if (!held.includes(season)) return release;
      if (absoluteEpisodes.every(known)) return { ...release, seasons: [] };
      return { ...release, episodes: absoluteEpisodes, absoluteEpisodes: [] };
    }
    if (seasons.length > 0 || absoluteEpisodes.every(known)) return release;
    const [only] = held;
    if (only !== undefined && held.length === 1) {
      if (absoluteEpisodes.every((number) => inSeason(only, number))) {
        return { ...release, seasons: [only], episodes: absoluteEpisodes, absoluteEpisodes: [] };
      }
    }
    return release;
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

/**
 * A release is for the anime when it names it, by any of its AniList titles, and holds episodes
 * the library knows. A batch matches each episode it holds. Reasons name only what the release
 * says.
 */
export function matchAnimeRelease(release: ParsedRelease, item: LibraryItem): ReleaseMatch {
  if (matchSeriesTitle(withSeason(release), item) !== undefined) {
    // The reason names the titles as the release gives them.
    const reason = matchSeriesTitle(release, item) ?? 'a different title';
    return { matches: false, reason };
  }
  if (release.special === 'movie' && item.episodes.length > 1) {
    return { matches: false, reason: 'a film, not an episode' };
  }
  const lookup = findReleaseEpisodes(animeNumbers(release, item.episodes), item.episodes);
  return lookup.found
    ? { matches: true, episodes: lookup.episodes }
    : { matches: false, reason: lookup.reason };
}

/** Each video that names episodes of the anime, read with the anime parser and its numbering. */
export const selectAnimeFiles = (files: readonly FileEntry[], item: LibraryItem): ImportFile[] =>
  selectEpisodeFiles(files, item, {
    parse: (name) => animeNumbers(animeReleaseParser.parse(name), item.episodes),
  });
