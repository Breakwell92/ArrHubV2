import type { LanguageCode } from '@arrhub/contracts';
import { parseLanguages, type ParsedLanguages } from '../common/language.js';

const code = (value: string) => value as LanguageCode;

// Chinese fansubs list their subtitles in a bracket: [CHS], [BIG5], [简繁内封字幕], [CHS_CHT_ENG_TH].
const CHINESE_WORD =
  /^(?:CHS|CHT|GB|BIG5|[简簡繁日英中]{1,4}(?:体|體|文)?(?:双语|雙語|语|語)?(?:内封|內封|内嵌|內嵌|外挂|外掛)?(?:字幕)?)$/i;
const CHINESE_CODES: Record<string, string> = {
  CHS: 'zh-Hans',
  GB: 'zh-Hans',
  CHT: 'zh-Hant',
  BIG5: 'zh-Hant',
};
const LETTERS: Record<string, string> = {
  简: 'zh-Hans',
  簡: 'zh-Hans',
  繁: 'zh-Hant',
  日: 'ja',
  英: 'en',
};
// Beside a Chinese one, these are subtitles too: [CHS&CHT&JPN].
const OTHER_CODES: Record<string, string> = {
  ENG: 'en',
  EN: 'en',
  JPN: 'ja',
  JP: 'ja',
  JAP: 'ja',
  TH: 'th',
  KOR: 'ko',
};
const MAYBE_CHINESE = /CHS|CHT|GB|BIG5|[简簡繁日英中]/i;
const BRACKET = /[[(]([^[\]()]{1,60})[\])]/g;

export interface ChineseSubtitles {
  subtitles: LanguageCode[];
  tokens: string[];
  /** The text without those brackets. */
  rest: string;
}

export function readChineseSubtitles(text: string): ChineseSubtitles {
  if (!MAYBE_CHINESE.test(text)) return { subtitles: [], tokens: [], rest: text };
  const subtitles = new Set<string>();
  const tokens: string[] = [];
  const rest = text.replace(BRACKET, (whole, inside: string) => {
    const parts = inside.split(/[_&＆/+\s]+/).filter(Boolean);
    if (!parts.some((part) => CHINESE_WORD.test(part))) return whole;
    for (const part of parts) {
      const upper = part.toUpperCase();
      const codes = CHINESE_WORD.test(part)
        ? (CHINESE_CODES[upper] ?? readLetters(part))
        : OTHER_CODES[upper];
      if (codes === undefined) continue;
      for (const found of [codes].flat()) subtitles.add(found);
      tokens.push(part);
    }
    return ' '.repeat(whole.length);
  });
  return { subtitles: [...subtitles].map(code), tokens, rest };
}

function readLetters(word: string): string[] {
  const codes = Array.from(word).flatMap((letter) => LETTERS[letter] ?? []);
  // 中 alone is Chinese. Beside 简 or 繁 it only says which Chinese.
  if (!/[简簡繁]/.test(word) && word.includes('中')) codes.unshift('zh');
  return codes;
}

// Words about subtitles and dubs that the shared rules don't read.
const EXTRA_TOKENS: readonly (readonly [RegExp, string?])[] = [
  [/(?<![\p{L}\d])(?:soft|hard)[-_. ]?subs?(?![\p{L}\d])/giu],
  [/(?<![\p{L}\d])multiple[-_. ]subtitles?(?![\p{L}\d])/giu],
  [/(?<![\p{L}\d])english[-_. ]translated(?![\p{L}\d])/giu, 'en'],
  // German releases: original with German subtitles, with English subtitles, and the dub.
  [/(?<![\p{L}\d])OmU(?![\p{L}\d])/gu, 'de'],
  [/(?<![\p{L}\d])OmeU(?![\p{L}\d])/gu, 'en'],
  [/(?<![\p{L}\d])(?:OV|DF)(?![\p{L}\d])/gu],
];

const SUBTITLE_LIST =
  /(?:Multiple[-_. ]Subtitles?|Multi[-_. ]?Subs?)\]?((?:\s{0,2}\[[A-Za-z]{2,3}(?:-[A-Za-z]{2})?\]){2,30})/i;
const RENAMED: readonly (readonly [RegExp, string])[] = [
  [/subt[ií]tulos\sen\sespa[ñn]ol/giu, 'Spanish Subtitles'],
  [/subt[ií]tulos/giu, 'Subtitles'],
  [/(?<![\p{L}\d])ES-LA(?![\p{L}\d])/gu, 'Latino'],
  [/(?<![\p{L}\d])ES-ES(?![\p{L}\d])/gu, 'Castellano'],
  // Erai-raws name the audio: "(JA)".
  [/(?<=\()JA(?=\))/g, 'Japanese'],
  // "Eng-Subs", "ENG softsubs": subtitles.
  [/(?<![\p{L}\d])([A-Za-z]{3})-Subs(?![\p{L}\d])/gu, '$1 Subs'],
  [/(?<=[A-Za-z]{3}\s)(?:soft|hard)subs(?![\p{L}\d])/giu, 'Subs'],
];

/** What an anime name says about languages, read by the shared rules and the ones above. */
export function parseAnimeLanguages(text: string): ParsedLanguages {
  const chinese = readChineseSubtitles(text);
  // Words the shared rules read under another name. The token keeps the word in the name.
  const renamed = new Map<string, string>();
  let rest = chinese.rest.replace(/english[-_. ]translated/giu, (match) =>
    ' '.repeat(match.length),
  );
  for (const [pattern, replacement] of RENAMED) {
    rest = rest.replace(pattern, (match: string, ...groups: unknown[]) => {
      const named = replacement.replace(/\$1/, String(groups[0]));
      renamed.set(named, match);
      return named;
    });
  }
  // "[Multiple Subtitle] [ENG][POR-BR][SPA]": the list after the claim names the subtitles.
  const listed = SUBTITLE_LIST.exec(rest)?.[1];
  const listedLanguages = listed === undefined ? undefined : parseLanguages(listed);
  if (listed !== undefined) rest = rest.replace(listed, ' '.repeat(listed.length));
  const common = parseLanguages(rest);
  const audio = new Set(common.audioLanguages);
  // On a Blu-ray disc, JPN says where the disc was made.
  if (/(?<![\p{L}\d])BDMV(?![\p{L}\d])/iu.test(text)) audio.delete(code('ja'));
  const subtitles = new Set([
    ...common.subtitleLanguages,
    ...chinese.subtitles,
    ...(listedLanguages?.audioLanguages ?? []),
    ...(listedLanguages?.subtitleLanguages ?? []),
  ]);
  let tokens = [
    ...common.languageTokens.filter((token) => !(token === 'JPN' && !audio.has(code('ja')))),
    ...chinese.tokens,
    ...(listedLanguages?.languageTokens ?? []),
  ];
  // Put back the words of the name: "Eng Subs" was "Eng-Subs".
  for (const [named, original] of renamed) {
    const words = named.split(' ');
    if (!words.every((word) => tokens.includes(word))) continue;
    tokens = [...tokens.filter((token) => !words.includes(token)), original];
  }
  for (const [pattern, language] of EXTRA_TOKENS) {
    for (const match of text.matchAll(pattern)) {
      tokens.push(match[0]);
      if (language !== undefined) subtitles.add(code(language));
    }
  }
  return {
    audioLanguages: [...audio],
    subtitleLanguages: [...subtitles],
    languageTokens: [...new Set(tokens)],
  };
}
