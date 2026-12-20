// Ported from Parser.cs in Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Sonarr contributors, GPL-3.0.
//
// Sonarr matches each way of numbering together with the title before it. Here a rule matches only
// the numbers, and the title is what comes before. That keeps every rule fast on any name.
import type { ParsedRelease } from '@arrhub/contracts';
import { isYear } from '../common/title.js';

/** The episodes a name covers, and where in the name they are written. */
export interface EpisodeMatch extends Partial<
  Pick<ParsedRelease, 'seasons' | 'episodes' | 'absoluteEpisodes' | 'airDate' | 'complete'>
> {
  start: number;
  end: number;
}

type Numbers = Partial<EpisodeMatch>;
type Groups = Record<string, string | undefined>;
interface Rule {
  pattern: RegExp;
  /** Undefined when the numbers make no sense, so that the next match or rule is tried. */
  read: (groups: Groups, text: string, end: number) => Numbers | undefined;
}

const MAX_RANGE = 2000;
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

const BEFORE = '(?<![\\p{L}\\d])';
const AFTER = '(?![\\p{L}\\d])';
const SEASON = '(?:S|(?:Seasons?|Saison|Stagione|Temporada|Сезон)[-_. ]?)';
const YEAR = '(?<year>(?:19|20)\\d{2})';
const MONTH = '(?<month>[01]\\d)';
const DAY = '(?<day>[0-3]\\d)';

const rule = (pattern: string, read: Rule['read']): Rule => ({
  pattern: new RegExp(pattern, 'giu'),
  read,
});

// Best first: the clearest way of numbering wins, wherever it is in the name.
const RULES: readonly Rule[] = [
  // Show (1955) - 1954-01-23 05 00 00, as Plex names recordings
  rule(
    `(?<=\\(\\d{4}\\)[-_. ]{1,4})${YEAR}-${MONTH}-${DAY}(?=(?:[-_. ]\\d{2}){3})`,
    ({ year, month, day }) => readDate(year, month, day),
  ),
  // 2018-10-12 at the start
  rule(`^${YEAR}(?<separator>[-_.]?)${MONTH}\\k<separator>${DAY}(?!\\d)`, ({ year, month, day }) =>
    readDate(year, month, day),
  ),
  // [01-02х01-18 из 20]: several seasons, so the episode numbers say little
  rule(`\\[(?<from>\\d{1,2})-(?<to>\\d{1,2})[xх]\\d{1,3}-\\d{1,3}`, ({ from, to }) => {
    const seasons = range(Number(from), Number(to));
    return seasons && { seasons };
  }),
  // S01E05, S1.Ep1, S2016E05, S01 - E01, Season 1 Episode 3
  rule(
    `${BEFORE}${SEASON}(?<season>\\d{1,4})[-_., ]{0,3}(?:Episodes?|серії|Ep?)[-_. ]?(?<episode>\\d{1,5})(?!\\d)`,
    readEpisodes,
  ),
  // 1x05, [02x01-02], with a Latin or a Cyrillic x
  rule(
    `${BEFORE}(?<season>\\d{1,2}|(?:19|20)\\d{2})[xх](?<episode>\\d{1,3})${AFTER}`,
    readEpisodes,
  ),
  // [01-08 из 08] without a season
  rule(
    '\\[\\s?(?<from>\\d{1,3})-(?<to>\\d{1,3})(?:\\s(?:из|of)\\s(?<total>\\d{1,3}))?\\]',
    ({ from, to, total }) => {
      if (Number(from) === 1 && Number(to) === Number(total))
        return { seasons: [1], complete: true };
      const episodes = range(Number(from), Number(to));
      return episodes && { seasons: [1], episodes };
    },
  ),
  // ShowS01E11E12
  rule('S(?<season>\\d{2})E(?<episode>\\d{2,3})(?!\\d)', readEpisodes),
  // [Cap.101]
  rule('\\[Cap[-_. ]{1,2}(?<season>\\d{1,2})(?<episode>\\d{2})\\]', ({ season, episode }) => ({
    seasons: [Number(season)],
    episodes: [Number(episode)],
  })),
  // Se.3 afl.3 en 4
  rule(
    `${BEFORE}Se\\.(?<season>\\d{1,4})[-_ ]?afl\\.(?<first>\\d{1,3})(?:(?:-|[-_ ]en[-_ ])(?<last>\\d{1,3}))?(?!\\d)`,
    ({ season, first, last = first }) => {
      const episodes = range(Number(first), Number(last));
      return episodes && { seasons: [Number(season)], episodes };
    },
  ),
  // S01-S07, S01 S04, Season 1-3, S01, Season 4, S2014
  rule(`${BEFORE}${SEASON}(?<season>\\d{1,2}|(?:19|20)\\d{2})${AFTER}`, readSeasons),
  // Show - Series 1 (1970)
  rule(`${BEFORE}Series[-_. ](?<season>\\d{1,2})(?=[-_. ]{0,2}(?:[([]|$))`, readSeasons),
  // 60.Bolum, 1. Bölüm
  rule(
    '(?<=[-_. ])(?<episode>\\d{1,4})[-_. ]{0,2}(?:BLM|B[oö]l[uü]m)(?!\\p{L})',
    ({ episode }) => ({ absoluteEpisodes: [Number(episode)] }),
  ),
  // 2018.04.28
  rule(`(?<!\\d)${YEAR}[-_. ]{1,3}${MONTH}[-_. ]{1,3}${DAY}(?!\\d)`, ({ year, month, day }) =>
    readDate(year, month, day),
  ),
  // 04.28.2018 and 28.04.2018, unless the name could mean both
  rule(
    `(?<!\\d)(?<first>\\d{2})[-_. ](?<second>\\d{2})[-_. ]${YEAR}(?!\\d)`,
    ({ first, second, year }) => {
      if (Number(first) <= 12 && Number(second) <= 12) return undefined;
      return readDate(year, first, second) ?? readDate(year, second, first);
    },
  ),
  // 23rd Feb 2024
  rule(
    `${BEFORE}(?<day>\\d{1,2})(?:st|nd|rd|th)[-_. ](?<month>${MONTHS.join('|')})[-_. ]${YEAR}(?!\\d)`,
    ({ year, month = '', day }) =>
      readDate(year, String(MONTHS.indexOf(month.toLowerCase()) + 1), day),
  ),
  // 20180428
  rule(`(?<!\\d)${YEAR}${MONTH}${DAY}(?!\\d)`, ({ year, month, day }) =>
    readDate(year, month, day),
  ),
  // 140722
  rule(`(?<=[-_.])(?<year>[1-9]\\d)${MONTH}${DAY}(?=[-_.])`, ({ year = '', month, day }) =>
    readDate(`20${year}`, month, day),
  ),
  // E01-E02 and E07 of a mini-series, E1206 of a daily soap
  rule(
    `(?<=[-_. ])E(?<first>\\d{2,4})(?:-?E(?<last>\\d{2,3}))?${AFTER}`,
    ({ first, last = first }) => {
      if (first === last && Number(first) > 99) return { absoluteEpisodes: [Number(first)] };
      const episodes = range(Number(first), Number(last));
      return episodes && { seasons: [1], episodes };
    },
  ),
  // EP03, Episode 3
  rule(`(?<=[-_. ])(?:Episode[-_. ]|Ep)[-_. ]?(?<episode>\\d{1,4})${AFTER}`, ({ episode }) => ({
    absoluteEpisodes: [Number(episode)],
  })),
  // Part 1, Part.Two, 3of6
  rule(
    `(?<=[-_. ])(?:Part[-_. ]?(?<part>\\d{1,2}|${NUMBER_WORDS.join('|')})|(?<count>\\d{1,2})of\\d{1,2})${AFTER}`,
    ({ part, count }) => {
      const value = (part ?? count ?? '').toLowerCase();
      const episode = NUMBER_WORDS.indexOf(value) + 1 || Number(value);
      return episode > 0 ? { seasons: [1], episodes: [episode] } : undefined;
    },
  ),
  // 103, 1013, and 10910 for episodes 9 and 10
  rule(
    '(?<=[-_.])(?<season>\\d{1,2})(?<first>\\d{2})(?<last>\\d{2})?(?=[-_.]|$)',
    ({ season, first, last }) => {
      if (Number(season) === 0 || Number(first) === 0) return undefined;
      if (last === undefined && isYear(Number(`${season ?? ''}${first ?? ''}`))) return undefined;
      if (last !== undefined && Number(last) !== Number(first) + 1) return undefined;
      const episodes = range(Number(first), Number(last ?? first));
      return episodes && { seasons: [Number(season)], episodes };
    },
  ),
  // 11-02 at the start
  rule('^(?<season>\\d{1,2})-(?<episode>\\d{2,3})(?!\\d)', ({ season, episode }) => ({
    seasons: [Number(season)],
    episodes: [Number(episode)],
  })),
];

// Numbers that look like episodes but aren't.
const NOT_EPISODES =
  /(?:360|480|540|576|720|1080|1440|2160)[pi]|\d{3,4}x\d{3,4}|(?<![a-z\d])[248]k(?![a-z\d])|[xh][-_. ]?26[456]|DD\W?5\W1|(?<![a-f\d])(?:8|10)[ -]?b(?:it)?(?![a-z\d])/gi;

export function findEpisodes(name: string): EpisodeMatch | undefined {
  // The same length, so that positions stay right.
  const text = name.replace(NOT_EPISODES, (match) => '~'.repeat(match.length));
  for (const { pattern, read } of RULES) {
    for (const match of text.matchAll(pattern)) {
      const end = match.index + match[0].length;
      const numbers = read(match.groups ?? {}, text, end);
      if (numbers !== undefined) return { end, ...numbers, start: match.index };
    }
  }
  return undefined;
}

// E06, -E06, - S01E06, -x06, -2x06 or -06. A bare number has to be joined by a dash.
const NEXT_EPISODE = new RegExp(
  [
    '[-_. ]{0,3}(?:S(?<season>\\d{1,4})[-_. ]?)?Ep?[-_. ]?(?<marked>\\d{1,4})(?!\\d)',
    `[-_. ]{0,3}(?<number>\\d{1,2})?x(?<crossed>\\d{1,3})${AFTER}`,
    `[-_](?<bare>\\d{1,3})${AFTER}`,
  ].join('|'),
  'iuy',
);
// "S2E1-16 of 16"
const TOTAL = /\s(?:of|из|із)\s(\d{1,3})(?!\d)/iuy;

function readEpisodes(groups: Groups, text: string, start: number): Numbers | undefined {
  const season = Number(groups['season']);
  const first = Number(groups['episode']);
  let end = start;
  let last = first;
  for (;;) {
    NEXT_EPISODE.lastIndex = end;
    const next = NEXT_EPISODE.exec(text)?.groups as Groups | undefined;
    if (next === undefined) break;
    const episode = Number(next['marked'] ?? next['crossed'] ?? next['bare']);
    // A real list counts up in one season. "S12E13-3_Acts" and "S01E04.2-45" are titles.
    if (Number(next['season'] ?? next['number'] ?? season) !== season) break;
    if (episode <= last || episode - first > MAX_RANGE) break;
    last = episode;
    end = NEXT_EPISODE.lastIndex;
  }

  TOTAL.lastIndex = end;
  const total = Number(TOTAL.exec(text)?.[1]);
  if (first === 1 && last > 1 && last === total) {
    return { seasons: [season], complete: true, end };
  }
  const episodes = range(first, last);
  return episodes && { seasons: [season], episodes, end };
}

const NEXT_SEASON = new RegExp(
  `(?:[-_. ]{1,3}|[-_. ]to[-_. ])(?<marker>${SEASON})?(?<season>\\d{1,2})${AFTER}(?!\\.\\d)`,
  'iuy',
);
// Words that make a season less than whole.
const PART_OF_SEASON =
  /[\])]?[-_. ]{1,3}(?:(?:Part|Vol|P)[-_. ]?\d{1,2}(?!\d)|EXTRAS|SUBPACK|Specials?(?!\p{L}))/iuy;

function readSeasons(groups: Groups, text: string, start: number): Numbers | undefined {
  const first = Number(groups['season']);
  const seasons = [first];
  let last = first;
  let end = start;
  while (first < 100) {
    NEXT_SEASON.lastIndex = end;
    const match = NEXT_SEASON.exec(text);
    if (match === null) break;
    const season = Number(match.groups?.['season']);
    if (match.groups?.['marker'] === undefined) {
      // "S01-05", or "S01 04" when nothing but words about the file can follow.
      const clear =
        match[0].startsWith('-') || /^(?:\s?[([]|$)/.test(text.slice(NEXT_SEASON.lastIndex));
      if (!clear || season <= last) break;
    }
    // "Season 1 S01" says the same twice.
    if (season < last) break;
    if (season > last) seasons.push(season);
    last = season;
    end = NEXT_SEASON.lastIndex;
  }

  PART_OF_SEASON.lastIndex = end;
  // Two seasons are the ends of a range, and more are a list.
  const covered = seasons.length === 2 ? range(first, last) : seasons;
  return covered && { seasons: covered, complete: !PART_OF_SEASON.test(text), end };
}

function range(first: number, last: number): number[] | undefined {
  if (last < first || last - first > MAX_RANGE) return undefined;
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

function readDate(year = '', month = '', day = ''): Numbers | undefined {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const real = date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
  return real && isYear(Number(year)) ? { airDate: date.toISOString().slice(0, 10) } : undefined;
}
