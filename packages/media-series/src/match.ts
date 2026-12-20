import type { Episode, LibraryItem, ParsedRelease, ReleaseMatch } from '@arrhub/contracts';
import { cleanSeriesTitle } from './clean-title.js';

/** How far a release's year may be from the year the series started. */
const YEAR_SLACK = 1;

const code = (season: number, episode: number) =>
  `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;

export type EpisodeLookup = { found: true; episodes: Episode[] } | { found: false; reason: string };

/**
 * The library episodes a release holds, by what its name says:
 * - an air date, for daily shows: every episode that aired that day
 * - a season and episodes: each one, and all must be known
 * - seasons alone, a season pack: every episode of each season
 * - absolute numbers, as anime uses: each one, and all must be known
 *
 * Reasons name only what the release says, never TMDB details.
 */
export function findReleaseEpisodes(
  release: Pick<ParsedRelease, 'airDate' | 'seasons' | 'episodes' | 'absoluteEpisodes'>,
  episodes: readonly Episode[],
): EpisodeLookup {
  const { airDate, seasons, absoluteEpisodes } = release;
  if (airDate !== undefined) {
    const aired = episodes.filter((episode) => episode.airDate === airDate);
    return aired.length > 0
      ? { found: true, episodes: aired }
      : { found: false, reason: `no episode aired on ${airDate}` };
  }

  const [season] = seasons;
  if (season !== undefined && seasons.length === 1 && release.episodes.length > 0) {
    const found: Episode[] = [];
    for (const number of release.episodes) {
      const episode = episodes.find(
        (known) => known.seasonNumber === season && known.episodeNumber === number,
      );
      if (!episode) return { found: false, reason: `${code(season, number)} is not known` };
      found.push(episode);
    }
    return { found: true, episodes: found };
  }

  if (seasons.length > 0) {
    const found: Episode[] = [];
    for (const number of seasons) {
      const inSeason = episodes.filter((episode) => episode.seasonNumber === number);
      if (inSeason.length === 0) {
        return { found: false, reason: `season ${String(number)} has no known episodes` };
      }
      found.push(...inSeason);
    }
    return { found: true, episodes: found };
  }

  if (absoluteEpisodes.length > 0) {
    const found: Episode[] = [];
    for (const number of absoluteEpisodes) {
      const episode = episodes.find((known) => known.absoluteNumber === number);
      if (!episode) return { found: false, reason: `episode ${String(number)} is not known` };
      found.push(episode);
    }
    return { found: true, episodes: found };
  }

  return { found: false, reason: 'no season or episode in the release name' };
}

/** The names a release may give the series, cleaned: each title, also with the year added. */
export const seriesNames = (item: LibraryItem): Set<string> => {
  const { title, originalTitle, alternativeTitles, year } = item.title;
  const names = [title, originalTitle, ...alternativeTitles].filter((name) => name !== undefined);
  const withYear = year === undefined ? [] : names.map((name) => `${name} ${String(year)}`);
  return new Set([...names, ...withYear].map(cleanSeriesTitle).filter(Boolean));
};

/** Whether a release names this series, and its year, if any, is within a year of the start. */
export function matchSeriesTitle(release: ParsedRelease, item: LibraryItem): string | undefined {
  const found = [release.title, ...release.alternativeTitles].filter((name) => name !== undefined);
  if (found.length === 0) return 'no title in the release name';
  const wanted = seriesNames(item);
  const withYear =
    release.year === undefined ? [] : found.map((name) => `${name} ${String(release.year)}`);
  if (![...found, ...withYear].some((name) => wanted.has(cleanSeriesTitle(name)))) {
    return `a different title: ${found.join(' / ')}`;
  }
  const { year } = item.title;
  if (
    release.year !== undefined &&
    year !== undefined &&
    Math.abs(release.year - year) > YEAR_SLACK
  ) {
    return `a different year: ${String(release.year)}`;
  }
  return undefined;
}

/**
 * A release is for the series when it names it and holds episodes the library knows. A multi-episode
 * file matches each episode, and a season pack every episode of the season.
 */
export function matchSeriesRelease(release: ParsedRelease, item: LibraryItem): ReleaseMatch {
  const wrongTitle = matchSeriesTitle(release, item);
  if (wrongTitle !== undefined) return { matches: false, reason: wrongTitle };
  const lookup = findReleaseEpisodes(release, item.episodes);
  return lookup.found
    ? { matches: true, episodes: lookup.episodes }
    : { matches: false, reason: lookup.reason };
}
