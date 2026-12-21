import type { GamePlatform, LibraryItem, ParsedRelease, ReleaseMatch } from '@arrhub/contracts';
import { cleanGameTitle, withoutEdition } from './clean-title.js';
import { platformInfo } from './platforms.js';

/** How far a release's year may be from the game's. */
const YEAR_SLACK = 1;

const variants = (name: string) => [cleanGameTitle(name), cleanGameTitle(withoutEdition(name))];

/**
 * A release is the game when one of its titles matches one of the game's, with or without an
 * edition, it is the game itself and not an update or DLC, and it is for one of `platforms`. A name
 * with no platform passes only when there is one platform, as its categories were searched.
 *
 * Reasons name only what the release says and ArrHub's platform names, never the game's details
 * from IGDB, as reasons can reach a model.
 */
export function matchGameRelease(
  release: ParsedRelease,
  item: LibraryItem,
  platforms: readonly GamePlatform[],
): ReleaseMatch {
  const { title, originalTitle, alternativeTitles, year } = item.title;
  const wanted = new Set(
    [title, originalTitle, ...alternativeTitles]
      .filter((name) => name !== undefined)
      .flatMap(variants)
      .filter(Boolean),
  );
  const found = [release.title, ...release.alternativeTitles].filter((name) => name !== undefined);
  if (found.length === 0) return { matches: false, reason: 'no title in the release name' };
  if (release.game?.update === true) return { matches: false, reason: 'an update, not the game' };
  if (release.game?.dlc === true) {
    return { matches: false, reason: 'downloadable content, not the game' };
  }
  if (!found.some((name) => variants(name).some((clean) => wanted.has(clean)))) {
    return { matches: false, reason: `a different title: ${found.join(' / ')}` };
  }
  if (
    release.year !== undefined &&
    year !== undefined &&
    Math.abs(release.year - year) > YEAR_SLACK
  ) {
    return { matches: false, reason: `a different year: ${String(release.year)}` };
  }
  if (platforms.length > 0) {
    if (release.platform !== undefined && !platforms.includes(release.platform)) {
      return {
        matches: false,
        reason: `for ${platformInfo(release.platform).name}, not a platform searched for`,
      };
    }
    if (release.platform === undefined && platforms.length > 1) {
      return { matches: false, reason: 'the release name says no platform' };
    }
  }
  return { matches: true, episodes: [] };
}
