// Ported from Parser.cs in Radarr and Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Radarr and Sonarr contributors, GPL-3.0.

/** Later numbers are part of a title, such as Blade Runner 2099. */
const LATEST_YEAR = 2050;

export const isYear = (value: number) => value >= 1880 && value <= LATEST_YEAR;

// Two titles in one name. The spaces keep "Fate/Zero" whole.
const BETWEEN_TITLES = /\s(?:AKA|[/|])\s/i;
const TITLE_IN_BRACKETS = /\s?\(\s?AKA\s([^()]+)\)/i;
const DOTTED_AKA = /(?<=[\s.(])A\.K\.A(?=[.\s])/i;

const LEADING_BRACKETS = /^(?:\[[^\]]*\]\s?)+(?=[^\s[])/;
const EDGES_START = /^[\s\-_.:|/,)\]]+/;
const EDGES_END = /[\s\-_:|/,([{]+$/;

/** Turns the part of a name that holds the titles into readable ones, first one first. */
export function readTitles(text: string): string[] {
  const words = toWords(text.replace(LEADING_BRACKETS, '').replace(DOTTED_AKA, 'AKA'));
  const titles = words
    .replace(TITLE_IN_BRACKETS, ' / $1')
    .split(BETWEEN_TITLES)
    .map((title) => title.replace(EDGES_START, '').replace(EDGES_END, '').trim())
    .filter((title) => title !== '');
  return [...new Set(titles)];
}

/** Dots and underscores become spaces, except in acronyms and after words such as "Dr.". */
function toWords(text: string): string {
  const spaced = text.replaceAll('_', ' ');
  // With real spaces, a dot that ends a word belongs to it.
  const parts = /\s/.test(spaced.trim())
    ? spaced.replace(/ AKA\./i, ' AKA ').split(/\.(?=\S)/)
    : spaced.split('.');

  let words = '';
  let inAcronym = false;
  parts.forEach((part, index) => {
    const next = parts[index + 1];
    const letter = /^\p{L}$/u.test(part);
    // "a" is usually a word: keep its dot only beside another single letter.
    const joins =
      part.toLowerCase() === 'a'
        ? inAcronym || (next !== undefined && /^\p{L}$/u.test(next))
        : letter && (inAcronym || (next !== undefined && !/^\d?$/.test(next)));
    if (next !== undefined && (joins || part.toLowerCase() === 'dr')) {
      words += `${part}.`;
      inAcronym = joins;
      if (!joins) words += ' ';
      return;
    }
    if (inAcronym && !letter) words += ' ';
    words += `${part} `;
    inAcronym = false;
  });
  return words.replace(/\s+/g, ' ').trim();
}
