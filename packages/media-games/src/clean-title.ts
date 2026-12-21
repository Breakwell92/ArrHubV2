// The film module's cleaning, from CleanMovieTitle in Radarr's Parser.cs, with what game names add:
// numbers written as Roman numerals, and edition words releases leave out or add.
// Copyright the Radarr contributors, GPL-3.0.

const UMLAUTS: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
// Dropped unless last, so "The Witness" and "Witness" match but "Of" does not vanish.
const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of']);
const ROMAN: Readonly<Record<string, string>> = {
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
  xi: '11',
  xii: '12',
  xiii: '13',
  xiv: '14',
  xv: '15',
  xvi: '16',
};
// What a release adds to or leaves off the game's name. Remasters and remakes are other games.
const EDITION =
  /\s(?:game of the year|goty|definitive|deluxe|complete|ultimate|gold|digital deluxe|standard|special|collectors?|anniversary|enhanced|premium)(?:\s(?:edition|version))?$|\s(?:edition|version)$/i;

const words = (title: string) =>
  title
    .trim()
    .toLowerCase()
    .replace(/[äöüß]/g, (letter) => UMLAUTS[letter] ?? letter)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/**
 * A title reduced to what tells games apart: lower case, no accents, punctuation or small words, and
 * Roman numerals as digits. "Starfall Odyssey II: The Return" and "Starfall.Odyssey.2.Return" match.
 */
export function cleanGameTitle(title: string): string {
  const all = words(title);
  return all
    .map((word, index) => (index > 0 ? (ROMAN[word] ?? word) : word))
    .filter((word, index) => index === all.length - 1 || !SMALL_WORDS.has(word))
    .join('');
}

/** The title without an edition at its end, such as "Game of the Year Edition". */
export function withoutEdition(title: string): string {
  let rest = title.trim();
  for (let round = 0; round < 3; round += 1) {
    const spaced = words(rest).join(' ');
    const shorter = ` ${spaced}`.replace(EDITION, '').trim();
    if (shorter === spaced || shorter === '') return rest;
    rest = shorter;
  }
  return rest;
}
