import type { LibraryItem, ParsedRelease, ReleaseMatch } from '@arrhub/contracts';
import { cleanFilmTitle } from './clean-title.js';

/** How far a release's year may be from the film's. Releases often carry the year it first showed. */
const YEAR_SLACK = 1;

/**
 * A release is the film when one of its titles matches one of the film's, and its year, if it has
 * one, is within a year. Radarr also accepts a release with no year.
 *
 * Reasons name only what the release says, never the film's TMDB details, as they can reach a model.
 */
export function matchFilmRelease(release: ParsedRelease, item: LibraryItem): ReleaseMatch {
  const { title, originalTitle, alternativeTitles, year } = item.title;
  const wanted = new Set(
    [title, originalTitle, ...alternativeTitles]
      .filter((name) => name !== undefined)
      .map(cleanFilmTitle)
      .filter(Boolean),
  );
  const found = [release.title, ...release.alternativeTitles].filter((name) => name !== undefined);
  if (found.length === 0) return { matches: false, reason: 'no title in the release name' };
  if (release.seasons.length > 0 || release.episodes.length > 0) {
    return { matches: false, reason: 'an episode or season, not a film' };
  }
  if (!found.some((name) => wanted.has(cleanFilmTitle(name)))) {
    return { matches: false, reason: `a different title: ${found.join(' / ')}` };
  }
  if (
    release.year !== undefined &&
    year !== undefined &&
    Math.abs(release.year - year) > YEAR_SLACK
  ) {
    return { matches: false, reason: `a different year: ${String(release.year)}` };
  }
  return { matches: true, episodes: [] };
}
