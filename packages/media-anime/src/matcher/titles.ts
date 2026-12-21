import type { LibraryItem, ParsedRelease } from '@arrhub/contracts';
import { cleanSeriesTitle } from '@arrhub/media-series';
import { findPart } from '@arrhub/parser';

/** The titles a release gives, first as written. */
export const releaseTitles = (release: ParsedRelease): string[] =>
  [release.title, ...release.alternativeTitles].filter((name) => name !== undefined);

/** The library anime's own titles: AniList's, in each language it has. */
export const itemTitles = (item: LibraryItem): string[] => {
  const { title, originalTitle, alternativeTitles } = item.title;
  return [title, originalTitle, ...alternativeTitles].filter((name) => name !== undefined);
};

/**
 * A title without the part or cour at its end, which the parser leaves in a title it can't split:
 * "Shingeki no Kyojin - The Final Season Part 2", "Mushoku Tensei 2nd Cour". Undefined when it
 * names none there.
 */
export const withoutPart = (title: string): string | undefined => {
  const found = findPart(title);
  if (found === undefined || title.slice(found.end).trim() !== '') return undefined;
  const rest = title.slice(0, found.start).replace(/[-_.,:;\s]+$/u, '');
  return rest === '' ? undefined : rest;
};

/** The part or cour one of the anime's titles names, as AniList names a later cour. */
export const partNamed = (titles: readonly string[]): number | undefined => {
  for (const title of titles) {
    const found = findPart(title);
    if (found !== undefined) return found.part;
  }
  return undefined;
};

// Words that the same title may have or leave out, as in Sonarr's clean titles.
const SMALL = new Set(['a', 'an', 'the', 'and', 'or', 'of']);

const words = (title: string): string[] =>
  title
    .split(/[^\p{L}\p{N}]+/u)
    .map(cleanSeriesTitle)
    .filter((word) => word !== '' && !SMALL.has(word));

/**
 * Whether `title` is the start of `longer`, in whole words, with more after it: "Attack on Titan"
 * starts "Attack on Titan Final Season", as a show's title starts the names of its later cours.
 */
export const startsTitle = (title: string, longer: string): boolean => {
  const start = words(title);
  const whole = words(longer);
  return (
    start.length > 0 &&
    whole.length > start.length &&
    start.every((word, index) => whole[index] === word)
  );
};
