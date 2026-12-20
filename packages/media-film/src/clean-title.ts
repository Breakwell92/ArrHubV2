// Ported from CleanMovieTitle in Parser.cs in Radarr (src/NzbDrone.Core/Parser), at commit 83f439c.
// Copyright the Radarr contributors, GPL-3.0.

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
// Dropped unless last, so "The Thing" and "Thing" match but "Of" does not vanish.
const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of']);

/**
 * A title reduced to what tells films apart: lower case, no accents, punctuation or small words.
 * "The Lord of the Rings: The Return of the King" and "Lord.of.the.Rings.Return.of.the.King" match.
 */
export function cleanFilmTitle(title: string): string {
  const trimmed = title.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const words = trimmed
    .toLowerCase()
    .replace(/[äöüß]/g, (letter) => UMLAUTS[letter] ?? letter)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    // An apostrophe joins: "Schindler's" is one word.
    .replace(/['’`]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return words
    .filter((word, index) => index === words.length - 1 || !SMALL_WORDS.has(word))
    .join('');
}
