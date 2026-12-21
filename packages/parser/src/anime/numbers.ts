// Ported from the anime rules in Parser.cs in Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Sonarr contributors, GPL-3.0.
//
// As in the series parser, a rule matches only the numbers, and the title is what comes before. That
// keeps every rule fast on any name.
import type { ParsedRelease } from '@arrhub/contracts';
import { isLanguageWord } from '../common/language.js';
import { findTag, isTagWord } from '../common/tags.js';
import { isYear } from '../common/title.js';

/** What a name says about the episodes it holds, and where in the name it says it. */
export interface AnimeNumbers extends Partial<
  Pick<ParsedRelease, 'seasons' | 'episodes' | 'absoluteEpisodes' | 'complete' | 'version'>
> {
  start: number;
  end: number;
}

type Numbers = Omit<AnimeNumbers, 'start' | 'end'> & { end?: number };
type Groups = Record<string, string | undefined>;
interface Rule {
  pattern: RegExp;
  /** Undefined when the numbers make no sense, so that the next match or rule is tried. */
  read: (groups: Groups, text: string, end: number, name: string) => Numbers | undefined;
}

const MAX_RANGE = 2000;
const BEFORE = '(?<![\\p{L}\\d])';
const AFTER = '(?![\\p{L}\\d])';
const SEASON = '(?:S|Seasons?[-_. ]?)';
// Numbers after these words count something other than episodes: "Movie 04", "Part 2".
const NOT_EPISODES_AFTER =
  '(?<!(?<![\\p{L}\\d])(?:Part|Parte|Vol|Cour|Act|Movies?|Films?|OVAs?|OAV|Batch|Shorts?|Specials?|Seasons?|S|E)[-_. ]{0,2})';
const VERSION = '(?:[-_. ]{0,2}v(?<version>\\d))?';

// `start` lists the characters a match can start with. Checking them first saves time.
const rule = (start: string, pattern: string, read: Rule['read']): Rule => ({
  pattern: new RegExp(`(?=[${start}])(?:${pattern})`, 'giu'),
  read,
});

// Title - 12, Title - 01 ~ 10, Title - 091-123, Title-01, Show 01 - 119, Title - 15.5
const DASH_NUMBER = rule(
  '\\d-',
  `(?:(?<from>(?<![\\d.])(?:0\\d{1,3}|1))[\\s.]{1,2})?(?:(?<=[\\s.])|(?<=\\p{L})(?=-\\d{2}))-[\\s.]{0,2}(?:EP|#)?(?<first>\\d{1,4})(?<fraction>(?:\\.\\d{1,2}){1,2})?(?:(?:[\\s.]?[-~][\\s.]?(?<last>\\d{1,4}))+)?${VERSION}(?![\\p{L}\\d])`,
  ({ from, first, last, fraction, version }, text, end) => {
    if (!endsNumbers(text.slice(end))) return undefined;
    // A half episode, such as 15.5, and an episode 0 are specials without a number of their own.
    if (fraction !== undefined || isZero(from ?? first, last)) return { complete: false };
    return readAbsolute(from ?? first, from === undefined ? last : (last ?? first), version);
  },
);

// [01], (01-25), {01}, [215 END], [01-24完], [12END]
const BRACKETED_NUMBER = rule(
  '[({',
  `[\\[({](?<first>\\d{1,4})(?:\\s?[-~]\\s?(?<last>\\d{1,4}))?\\s?(?:END|Fin|完)?${VERSION}[\\])}]`,
  ({ first = '', last, version }) => {
    if (last === undefined && isYear(Number(first)) && first.length === 4) return undefined;
    return readAbsolute(first, last, version);
  },
);

// Title 01 Episode Title, Title.100, Title 1017-1088, Title 1-13
const BARE_NUMBER = rule(
  '\\d',
  `(?<=^|[\\s.])(?<!\\d\\.)${NOT_EPISODES_AFTER}(?<first>\\d{1,4})(?:[\\s.]?-[\\s.]?(?<last>\\d{1,4}))?${VERSION}(?=[\\s.]|$)`,
  ({ first = '', last, version }, _text, end, name) => {
    if (last === undefined && (first.length < 2 || isYear(Number(first)))) return undefined;
    // Words about the file come after the episode, so a number after them is about the file.
    const tag = findTag(name);
    if (tag !== -1 && tag < end) return undefined;
    return readAbsolute(first, last, version);
  },
);

// Best first: the clearest way of numbering wins, wherever it is in the name.
const RULES: readonly Rule[] = [
  // Season 1, 2 & 3, S1 + S2, S01.&.S02
  rule(
    's',
    `${BEFORE}${SEASON}(?<first>\\d{1,2})(?<rest>(?:[-_. ]{0,2}(?:,|&|\\+|and)[-_. ]{0,2}${SEASON}?\\d{1,2}${AFTER}){1,9})`,
    ({ first, rest = '' }) => {
      const seasons = [Number(first), ...(rest.match(/\d+/g) ?? []).map(Number)];
      return { seasons: [...new Set(seasons)], complete: true };
    },
  ),
  // S01E05, S01E01-E12, S01E01-02-03 - 001-002-003, Season 02 E01-13, S01E01v2
  rule(
    's',
    `${BEFORE}(?:S(?<season>\\d{1,4})[-_. ]?|Season[-_. ](?<long>\\d{1,2})[-_. ])Ep?(?<episode>\\d{1,4})(?!\\d)`,
    ({ season, long, episode }, text, end) =>
      readEpisodes(Number(season ?? long), Number(episode), text, end),
  ),
  // 10x14 214, 0x01
  rule(
    '\\d',
    `${BEFORE}(?<season>\\d{1,2})x(?<episode>\\d{2,3})${AFTER}`,
    ({ season, episode }, text, end) => readEpisodes(Number(season), Number(episode), text, end),
  ),
  // S2 - 03, S3 -  15, S03 - EP14, S2 [05], S21 1000, 2nd Season Part 2 - 11, S3 Cour 2 - 05
  rule(
    's\\d',
    `(?:${BEFORE}${SEASON}(?<season>\\d{1,2})|${BEFORE}(?<nth>\\d{1,2})(?:st|nd|rd|th)[-_. ]Season)(?:[-_. ]{1,3}(?:Part|Cour)[-_. ]?\\d{1,2})?(?:\\s{1,3}-\\s{1,3}|\\s{1,3}|\\]?\\s?\\[)(?:EP?|Episode\\s?|#)?(?<first>\\d{1,4})(?:[-~](?<last>\\d{1,4}))?${VERSION}\\]?(?![\\p{L}\\d.])`,
    ({ season, nth, first = '', last, version }) => {
      if (first.length === 4 && isYear(Number(first))) return undefined;
      const seasons = [Number(season ?? nth)];
      if (isZero(first, last)) return { seasons, complete: false };
      const absoluteEpisodes = range(Number(first), Number(last ?? first));
      return (
        absoluteEpisodes && {
          seasons,
          absoluteEpisodes,
          complete: false,
          ...readVersion(version),
        }
      );
    },
  ),
  // S01, (Season 04), S01-S04, S01-04, Season 1-2, 2nd Season
  rule(
    's\\d',
    `(?:${BEFORE}${SEASON}(?<first>\\d{1,2})(?:[-_. ]?(?:-|to)[-_. ]?${SEASON}?(?<last>\\d{1,2}))?|${BEFORE}(?<nth>\\d{1,2})(?:st|nd|rd|th)[-_. ]Season)(?:[-_. ]?v(?<version>\\d))?${AFTER}`,
    ({ first, last, nth, version }, text, end) => {
      const from = Number(first ?? nth);
      const seasons = range(from, Number(last ?? from), 0);
      const complete = !PART_OF_SEASON.test(text.slice(end));
      return seasons && { seasons, complete, ...readVersion(version) };
    },
  ),
  // Episode 5, Episodes 41-50, EP171, Ep01-12, E195, e66, #957, 第1008話, 857集
  rule(
    'e#第\\d',
    `(?:${BEFORE}(?:Episodes?|EP|E|#|第)[-_. ]?(?<first>\\d{1,4})[话話集]?(?:\\s?[-~]\\s?(?:EP?)?(?<last>\\d{1,4}))?|${BEFORE}(?<counted>\\d{1,4})[话話集])${VERSION}(?![\\p{L}\\d])`,
    ({ first, last, counted, version }) => readAbsolute(first ?? counted, last, version),
  ),
  DASH_NUMBER,
  BRACKETED_NUMBER,
  BARE_NUMBER,
];

// What can follow an episode number. "Title - 100 Years Quest - 01" has a number in its title.
const AFTER_NUMBER =
  /^(?:END|Fin|Final|Finale|Special|OVA|OVD|ONA|NCOP|NCED|VOSTFR|Batch|Complete|Raw)$/i;

function endsNumbers(rest: string): boolean {
  const next = /^[\s.]*([^\s.])([\p{L}\d-]*)/u.exec(rest);
  if (next === null) return true;
  const [, first = '', word = ''] = next;
  if (!/[\p{L}\d]/u.test(first)) return true;
  const whole = first + word;
  return AFTER_NUMBER.test(whole) || isTagWord(whole) || isLanguageWord(whole);
}

// Numbers that look like episodes but are about the file. Fullwidth digits count as digits.
const NOT_NUMBERS = new RegExp(
  [
    '\\d{3,4}[pi]',
    '\\d{3,4}\\s?[x×*]\\s?\\d{3,4}',
    '[xh][-_. ]?26[456]',
    '\\d{1,2}[- ]?bits?',
    '10b',
    'Hi10p?',
    '[248]k',
    '\\d+(?:\\.\\d+)?\\s?[MG]i?B',
    '\\d+k?Hz',
    '(?:AAC|E?-?AC-?3|DDP?|FLAC|Opus|DTS|PCM|TrueHD|MP3)\\s?\\d(?:\\.\\d)?',
    '(?<![\\d.])\\d\\.\\d(?=[\\s\\])/]|$)',
    'E?-?AC-?3',
    'DTS-HD',
    '[\\[(][0-9A-F]{8}[\\])]',
    '\\dx(?=\\p{L})',
    '(?<=\\p{L})x\\d',
    '\\d{1,2}:\\d{1,2}',
    '\\d{6,}',
  ]
    .join('|')
    .replace(/^/, '(?<![\\p{L}\\d])(?:')
    .concat(')(?![\\p{L}\\d])'),
  'giu',
);

let lastName = '';
let lastMasked = '';

/** The name with the numbers about the file blanked out. Positions stay the same. */
export function maskNumbers(name: string): string {
  // The parser asks twice for the same name.
  if (name !== lastName) {
    lastName = name;
    lastMasked = name
      .replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10))
      .replaceAll('_', ' ')
      .replace(NOT_NUMBERS, (match) => '~'.repeat(match.length));
  }
  return lastMasked;
}

export function findNumbers(name: string): AnimeNumbers | undefined {
  const text = maskNumbers(name);
  for (const { pattern, read } of RULES) {
    for (const match of text.matchAll(pattern)) {
      const matchEnd = match.index + match[0].length;
      const numbers = read(match.groups ?? {}, text, matchEnd, name);
      if (numbers === undefined) continue;
      return (
        episodeBefore(text, match.index, numbers) ?? {
          end: matchEnd,
          ...numbers,
          start: match.index,
        }
      );
    }
  }
  return undefined;
}

/** "Spy x Family - 37 (Spy x Family Season 2)": the season of an episode, not a season pack. */
function episodeBefore(text: string, before: number, pack: Numbers): AnimeNumbers | undefined {
  const { seasons = [], episodes = [], absoluteEpisodes = [] } = pack;
  if (seasons.length !== 1 || episodes.length > 0 || absoluteEpisodes.length > 0) return undefined;
  for (const match of text.matchAll(DASH_NUMBER.pattern)) {
    if (match.index >= before) return undefined;
    const end = match.index + match[0].length;
    const numbers = DASH_NUMBER.read(match.groups ?? {}, text, end, text);
    if (numbers?.absoluteEpisodes !== undefined) {
      return { ...numbers, seasons, complete: false, start: match.index, end };
    }
  }
  return undefined;
}

/** Where a "Title - 15.5" or "Title - 01" ends the title, even when other numbers win. */
export function findDashNumber(name: string): number {
  const text = maskNumbers(name);
  for (const match of text.matchAll(DASH_NUMBER.pattern)) {
    if (endsNumbers(text.slice(match.index + match[0].length))) return match.index;
  }
  return -1;
}

const NEXT_EPISODE = /(?:-E?|E|[-_. ]E)(\d{1,4})(?!\d)/iy;
const VERSION_AFTER = /[-_. ]{0,2}v(\d)(?![\p{L}\d])/iuy;
// "S01E01.001", "S01E01-02 (001-002)", "10x14 214". Three digits, as in Sonarr.
const ABSOLUTE_AFTER = /[-_. (]{1,4}(\d{3})((?:-\d{3})*)\)?(?![\p{L}\d])/uy;
// Words that make a season less than whole.
const PART_OF_SEASON =
  /^[\])]?[-_.,: ]{1,3}(?:(?:Part|Cour|Vol|P)[-_. ]?\d{1,2}(?!\d)|EXTRAS|SUBPACK|Specials?(?!\p{L}))/iu;

function readEpisodes(season: number, first: number, text: string, start: number): Numbers {
  let end = start;
  let last = first;
  for (;;) {
    NEXT_EPISODE.lastIndex = end;
    const next = NEXT_EPISODE.exec(text);
    const episode = Number(next?.[1]);
    if (next === null || episode <= last || episode - first > MAX_RANGE) break;
    last = episode;
    end = NEXT_EPISODE.lastIndex;
  }

  VERSION_AFTER.lastIndex = end;
  const version = VERSION_AFTER.exec(text);
  if (version !== null) end = VERSION_AFTER.lastIndex;

  ABSOLUTE_AFTER.lastIndex = end;
  const found = ABSOLUTE_AFTER.exec(text)?.[0].match(/\d{3}/g)?.map(Number) ?? [];
  const absoluteEpisodes = range(found[0] ?? 0, found.at(-1) ?? 0);
  if (absoluteEpisodes !== undefined) end = ABSOLUTE_AFTER.lastIndex;

  return {
    seasons: [season],
    episodes: range(first, last) ?? [],
    absoluteEpisodes: absoluteEpisodes ?? [],
    complete: false,
    ...readVersion(version?.[1]),
    end,
  };
}

const isZero = (first?: string, last?: string) => Number(first) === 0 && last === undefined;

function readAbsolute(first = '', last = first, version?: string): Numbers | undefined {
  const absoluteEpisodes = range(Number(first), Number(last));
  if (absoluteEpisodes === undefined) return undefined;
  return { absoluteEpisodes, complete: false, ...readVersion(version) };
}

const readVersion = (version: string | undefined) =>
  version === undefined ? {} : { version: Number(version) };

function range(first: number, last: number, lowest = 1): number[] | undefined {
  if (first < lowest || last < first || last - first > MAX_RANGE) return undefined;
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}
