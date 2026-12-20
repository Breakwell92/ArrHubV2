// Ported in part from Parser.cs in Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Sonarr contributors, GPL-3.0.
import { parseLanguages } from '../common/language.js';
import { findTag } from '../common/tags.js';
import { isYear, readTitles } from '../common/title.js';
import { readChineseSubtitles } from './languages.js';

const CJK = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Hangul}';
const HAS_CJK = new RegExp(`[${CJK}]`, 'u');
// Chinese, Japanese or Korean words, with the spaces and marks between them. A title in another
// script beside them is split off only where a space or a mark separates the two.
const CJK_RUN = new RegExp(
  `(?<![\\p{L}\\d-])[${CJK}](?:[${CJK}\\dー・〜～~！？、。「」『』（）\\s-]{0,200}[${CJK}])?[\\d０-９]{0,4}(?![\\p{L}\\d-])`,
  'gu',
);
const SEPARATORS = /^[\s_·・/|:,.\-~]+|[\s_·・/|:,\-~]+$/g;

// Words that say something about the release rather than name it.
const NOTE_WORDS =
  /(?<![\p{L}\d])(?:batch|weekly|unofficial|repost|complete|serie|uncensored|uncut|bdmv|dvd[-_]?iso|hidive|crunchyroll|funi(?:mation|-?dl|dub)?|adn|b-global|baha|viutv|soft[-_. ]?subs?|hard[-_. ]?subs?|multiple[-_. ]subtitles?|audio only|captions?|doblaje|bd(?:\d{3,4}p?)?|web|\d{3,4}p|v\d|[48]k|(?:cour|part|vol|season|act)\.?\s?\d{1,2})(?![\p{L}\d])|新番/iu;
const NOTE_CASED = /(?<![\p{L}\d])(?:CC|END|OV|OmU|OmeU|DF|Synchro)(?![\p{L}\d])/u;
// "(US, Discotek)": where a disc was sold, and by whom.
const REGION = /^(?:US|UK|JP|EU|AU|CA|R[1-6])(?:,|\s|$)/;
// 国语 and 粵語 name a language, 中文配音 and 中配版 a dub.
const CHINESE_NOTE = /^\p{sc=Han}{1,4}(?:[语語]|配音|配版)$/u;
const SPECIAL_ONLY = /^(?:Movies?|Films?|Film\/Movie|OVAs?|Specials?|Extras?|NCOP|NCED)$/i;
const NUMBERS_ONLY = /^[\d\s.,~+&*x×:#-]*$/i;
const HASH = /^[0-9A-F]{8}$/i;
const SIZE = /^\d{1,4}(?:[.,]\d{1,2})?\s?[KMGT]i?B$/i;

/**
 * True for text in a name that says something about the release instead of naming it. With
 * `group`, true for text that can't be a group.
 */
export function isNote(text: string, { group = false } = {}): boolean {
  const key = `${group ? 'g' : 'n'}${text}`;
  let note = notes.get(key);
  if (note === undefined) {
    if (notes.size > 5000) notes.clear();
    note = readNote(text.trim(), group);
    notes.set(key, note);
  }
  return note;
}

// The same brackets come up again and again: [1080p], [Dual Audio].
const notes = new Map<string, boolean>();

function readNote(trimmed: string, group: boolean): boolean {
  // A group can be a number: [0000].
  const number = group && /^\d{3,}$/.test(trimmed) && !isYear(Number(trimmed));
  return (
    (NUMBERS_ONLY.test(trimmed) && !number) ||
    HASH.test(trimmed) ||
    SIZE.test(trimmed) ||
    SPECIAL_ONLY.test(trimmed) ||
    REGION.test(trimmed) ||
    CHINESE_NOTE.test(trimmed) ||
    findTag(trimmed) !== -1 ||
    NOTE_CASED.test(trimmed) ||
    NOTE_WORDS.test(trimmed) ||
    readChineseSubtitles(`[${trimmed}]`).tokens.length > 0 ||
    (group ? namesLanguages(trimmed) : /^[A-Z]{1,3}$/.test(trimmed) || isAboutLanguages(trimmed))
  );
}

/** "Dual-Audio" and "ENG" can't be a group, but "Inka-Subs" and "DB DUBS" can. */
function namesLanguages(text: string): boolean {
  const { audioLanguages, subtitleLanguages, languageTokens } = parseLanguages(text);
  return (
    audioLanguages.length + subtitleLanguages.length > 0 ||
    languageTokens.some((token) => /dual|multi/i.test(token))
  );
}

const LANGUAGE_FILLER =
  /(?<![\p{L}\d])(?:audio|tracks?|subs?|subtitles?|external|internal|only|and|with)(?![\p{L}\d])/giu;

/** "English Dub", "JPN audio ENG sub", but not "Series English Name". */
function isAboutLanguages(text: string): boolean {
  const tokens = parseLanguages(text).languageTokens;
  if (tokens.length === 0) return false;
  let rest = text;
  for (const token of tokens) rest = rest.replace(token, ' ');
  rest = rest.replace(LANGUAGE_FILLER, ' ');
  return (rest.match(/\p{L}{2,}/gu) ?? []).length <= 1;
}

export interface Titles {
  titles: string[];
  year?: number;
  /** Where in the region the titles end and the words about the release start. */
  end: number;
}

const YEAR_AT_START = /^\s*[([]((?:19|20)\d{2})[)\]]\s*/;
const YEAR_AT_END = /[-_. ([]((?:19|20)\d{2})[-_. )\]]{0,5}$/;
const OPEN_AT_END = /[-_:,|+([{\s]+$/;
// "Another OVA", "Title S02 Specials", "Title v2": words at the end that are not the title.
const TRAILING_WORDS =
  /(?:[\s_-]+|\.)(?:v\d|OVAs?|OAV|ONA|OVD|Specials|Movies|(?<!The\s)Movie|NCOP|NCED|Batch|Unofficial|Complete|\(Complete\)|(?:Season[-_. ]?|S|Vol(?:ume)?\.?\s?)\d{1,2})$/i;

/** Reads the part of a name before its numbers. `keepYear` keeps a year at the end in the title. */
export function readTitleRegion(region: string, { keepYear = false } = {}): Titles {
  // Brackets at the start that say something about the release: [BDMV], [台配].
  const leading = /^(?:\s*\[([^\]]*)\])*/.exec(region)?.[0] ?? '';
  let skip = 0;
  for (const match of leading.matchAll(/\s*\[([^\]]*)\]/g)) {
    if (!isNote(match[1] ?? '') && !/配$/.test(match[1] ?? '')) break;
    skip = match.index + match[0].length;
  }
  let text = region.slice(skip).trim();
  let year: number | undefined;

  // [Group][Title][01][1080p] and ★01月新番[Title][01]: titles in brackets.
  if (/^[[★]|\]\[/.test(text)) {
    const pieces = text
      .split(/[[\]]/)
      .map((piece) => piece.trim())
      .filter((piece) => piece !== '');
    const kept = pieces.filter((piece) => {
      if (/^(?:19|20)\d{2}$/.test(piece)) year ??= Number(piece);
      return !isNote(piece);
    });
    const titles = rank(
      kept.flatMap((piece) => piece.split(/\s?[/|]\s?|\s_\s/)).flatMap(readAnimeTitles),
    );
    return { titles, ...(year !== undefined && { year }), end: region.length };
  }

  const start = YEAR_AT_START.exec(text);
  if (start?.[1] !== undefined) {
    year = Number(start[1]);
    text = text.slice(start[0].length);
  }
  const notes = findNote(text);
  const end = notes === -1 ? region.length : region.indexOf(text) + notes;
  if (notes !== -1) text = text.slice(0, notes);
  // "Title (Other Title)" names the same show twice.
  const others: string[] = [];
  text = text.replace(/\s\(([^()]{2,200})\)/g, (whole, inside: string) => {
    if (isNote(inside)) return whole;
    others.push(inside);
    return '';
  });
  for (let previous = ''; previous !== text;) {
    previous = text;
    text = text.replace(OPEN_AT_END, '').replace(TRAILING_WORDS, '');
    const match = YEAR_AT_END.exec(text);
    if (!keepYear && match?.[1] !== undefined && match.index > 0 && isYear(Number(match[1]))) {
      year ??= Number(match[1]);
      text = text.slice(0, match.index);
    }
  }
  const titles = rank([...readAnimeTitles(text), ...others.flatMap(readAnimeTitles)]);
  return { titles, ...(year !== undefined && { year }), end };
}

/** Where the first bracket that says something about the release starts, or -1. */
export function findNote(text: string): number {
  // Brackets before the title, such as [BDMV][261125], don't end it.
  const leading = /^(?:\s*\[[^\]]*\])*/.exec(text)?.[0].length ?? 0;
  for (const match of text.matchAll(/[[({]([^[\](){}]{0,200})[\])}]/g)) {
    const inside = match[1] ?? '';
    if (match.index < Math.max(leading, 1) || /^(?:19|20)\d{2}$/.test(inside)) continue;
    if (isNote(inside)) return match.index;
  }
  return -1;
}

// "R.O.D" and "A.D. Police" keep their dots, which the shared rules drop in a name with spaces.
const ACRONYM = /(?<![A-Za-z\d.])(?:\p{L}\.){2,}(?:\p{L}(?![\p{L}\d]))?/gu;
const KEPT_DOT = '\u2024';

function readAnimeTitles(text: string): string[] {
  const kept =
    /\s/.test(text.trim()) || HAS_CJK.test(text)
      ? text.replace(ACRONYM, (acronym) => acronym.replaceAll('.', KEPT_DOT))
      : text;
  return readTitles(kept).map((title) => title.replaceAll(KEPT_DOT, '.'));
}

/**
 * Takes titles read by readAnimeTitles. Splits those that mix scripts, such as "Anime Series 海賊王",
 * and puts the titles in Latin letters first. Most indexers search by those.
 */
function rank(titles: readonly string[]): string[] {
  const tiers: string[][] = [[], [], []];
  for (const title of titles) {
    const clean = title.replace(SEPARATORS, '').trim();
    if (clean === '') continue;
    if (!HAS_CJK.test(clean)) {
      tiers[0]?.push(clean);
      continue;
    }
    for (const piece of splitScripts(clean)) {
      tiers[HAS_CJK.test(piece) ? 2 : 1]?.push(piece);
    }
  }
  const seen = new Set<string>();
  return tiers.flat().filter((title) => {
    const key = title.toLowerCase();
    if (seen.has(key) || !/[\p{L}\p{N}]/u.test(title)) return false;
    seen.add(key);
    return true;
  });
}

function splitScripts(title: string): string[] {
  const pieces: string[] = [];
  let last = 0;
  for (const match of title.matchAll(CJK_RUN)) {
    pieces.push(title.slice(last, match.index), match[0]);
    last = match.index + match[0].length;
  }
  pieces.push(title.slice(last));
  return pieces.flatMap((piece) => readAnimeTitles(piece.replace(SEPARATORS, '')).slice(0, 1));
}

export interface Notes {
  titles: string[];
  /** "| Natsume Yuujinchou Shichi - 89": another way of numbering, beside the alternative title. */
  absolute?: number;
}

// Text that only says which season or episode a title is about.
const SEASON_SUFFIX = /(?:^|\s)(?:Season\s?S?|S)\d{1,2}$|\s\((?:Season|S)\s?\d{1,2}\)$/i;
const EPISODE_SUFFIX = /\s-\s(?:(\d{1,4})|第.{1,4}[話话集])$/;
const YEAR_SUFFIX = /\s(?:19|20)\d{2}$/;
const EPISODE_TITLE = /S\d{1,4}E\d{1,4}|\(OVA(?:\s\d{1,2})?\)/i;

/**
 * Reads the other titles in the part of a name after the numbers: "(Alt Title, Multi-Subs)",
 * "| Alt Title | Season 2", and text after the last bracket.
 */
export function readNotes(text: string, { pipes = true } = {}): Notes {
  const [first = '', ...rest] = splitTopLevel(text);
  const candidates = [
    ...[...first.matchAll(/\(([^()]{1,300})\)/g)].map((match) => match[1] ?? ''),
    // "[Batch] Bleach Sennen Kessen hen"
    /[\])]\s{1,4}([^[\]()|]{2,200})$/.exec(first)?.[1] ?? '',
    ...(pipes ? rest : []),
  ];

  const titles: string[] = [];
  let absolute: number | undefined;
  for (const candidate of candidates) {
    // Words about the file, or an episode's own title: "Goodbye Once Again (S01E25) (OVA)".
    if (findTag(candidate) !== -1 || EPISODE_TITLE.test(candidate) || REGION.test(candidate))
      continue;
    const bare = candidate
      .replace(/\[[^\]]*\]/g, '')
      .replace(/\(([^()]*)\)/g, (whole, inside: string) => (isNote(inside) ? '' : whole))
      .replace(/^\s*\((.*)\)\s*$/, '$1')
      .trim();
    for (const part of bare.split(/\s[/|]\s/)) {
      let title = part.trim();
      for (let previous = ''; previous !== title;) {
        previous = title;
        const episode = EPISODE_SUFFIX.exec(title);
        if (episode?.[1] !== undefined) absolute ??= Number(episode[1]);
        title = title
          .replace(EPISODE_SUFFIX, '')
          .replace(SEASON_SUFFIX, '')
          .replace(YEAR_SUFFIX, '')
          .replace(TRAILING_WORDS, '')
          .trim();
      }
      // "Tensei Kizoku, Kantei Skill, Multi-Subs" is one title and a note. Commas between long
      // pieces separate whole titles.
      const pieces = title.split(/,\s/).filter((piece) => !isNote(piece));
      const whole = pieces.length > 1 && pieces.every((piece) => piece.split(/\s+/).length >= 4);
      for (const piece of whole ? pieces : [pieces.join(', ')]) {
        if (piece.length > 1 && !isNote(piece)) titles.push(piece);
      }
    }
  }
  return {
    titles: rank(titles.flatMap(readAnimeTitles)),
    ...(absolute !== undefined && { absolute }),
  };
}

/** Splits at each "|" that is not inside brackets. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '[' || char === '(' || char === '{') depth += 1;
    else if ((char === ']' || char === ')' || char === '}') && depth > 0) depth -= 1;
    else if (char === '|' && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}
