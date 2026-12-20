// Words ported from LanguageParser.cs in Radarr and Sonarr (src/NzbDrone.Core/Parser).
// Copyright the Radarr and Sonarr contributors, GPL-3.0.
import type { LanguageCode, ParsedRelease } from '@arrhub/contracts';

export type ParsedLanguages = Pick<
  ParsedRelease,
  'audioLanguages' | 'subtitleLanguages' | 'languageTokens'
>;

/** Words that name a language wherever they come after the title. */
const NAMES = wordTable({
  af: 'afrikaans',
  ar: 'arabic',
  az: 'azerbaijani',
  bg: 'bulgarian bgaudio',
  bn: 'bengali',
  ca: 'catalan catalán català',
  cs: 'czech cze',
  da: 'danish',
  de: 'german ger swissgerman videomann',
  el: 'greek',
  en: 'english eng inglés ingles',
  es: 'spanish español castellano',
  'es-419': 'latino',
  fa: 'persian farsi',
  fi: 'finnish',
  fr: 'french truefrench fre fra vf vf2 vff vfi vfq',
  ga: 'irish gaeilge',
  he: 'hebrew',
  hi: 'hindi',
  hu: 'hungarian hun',
  is: 'icelandic',
  it: 'italian ita',
  ja: 'japanese jap jpn',
  ka: 'georgian',
  kn: 'kannada',
  ko: 'korean kor',
  lt: 'lithuanian',
  lv: 'latvian lav lv',
  ml: 'malayalam',
  mn: 'mongolian khalkha',
  mr: 'marathi',
  nl: 'dutch',
  'nl-BE': 'flemish',
  no: 'norwegian',
  pl: 'polish',
  pt: 'portuguese',
  'pt-BR': 'brazilian dublado pt-br',
  rm: 'romansh romansch rumantsch',
  ro: 'romanian',
  ru: 'russian rus',
  sk: 'slovak',
  sq: 'albanian',
  sv: 'swedish',
  ta: 'tamil',
  te: 'telugu',
  th: 'thai',
  tl: 'tagalog',
  tr: 'turkish tur',
  uk: 'ukrainian ukr',
  ur: 'urdu',
  uz: 'uzbek',
  vi: 'vietnamese',
  zh: 'chinese mandarin cantonese',
});

/** Short or ordinary words. They count only beside another language or an audio format. */
const WEAK_NAMES = wordTable({
  ca: 'cat',
  da: 'dan',
  en: 'ing',
  es: 'esp spa',
  fi: 'fin',
  hi: 'hin',
  ka: 'geo kat',
  lv: 'lat',
  no: 'nor',
  pl: 'pol',
  pt: 'por',
  ta: 'tam',
  te: 'tel',
  th: 'tha',
  vi: 'vie',
  zh: 'chi',
});

/** Codes count only in capitals: "En" and "de" are words. */
const CODES = wordTable({
  bg: 'BG',
  cs: 'CZ',
  de: 'DE',
  en: 'EN',
  es: 'ES',
  fr: 'FR',
  hu: 'HU',
  ka: 'KA',
  lt: 'LT',
  pl: 'PL',
  ru: 'RU',
  sk: 'SK',
});
const WEAK_CODES = wordTable({
  it: 'IT',
  ja: 'JA',
  ko: 'KO',
  nl: 'NL',
  pt: 'PT',
  ro: 'RO',
  uk: 'UA',
});

/** A country beside "Dubbed" means its language. */
const COUNTRIES = wordTable({ az: 'azerbaijan', uz: 'uzbekistan' });

/** Languages written together with "dub", "lek" or "subs", such as PLDUB and ESubs. */
const JOINED_CODES = wordTable({
  de: 'ger',
  en: 'e en eng',
  es: 'es spa',
  fr: 'fr french',
  he: 'heb',
  hu: 'hun',
  it: 'ita',
  nl: 'nl',
  pl: 'pl',
  ro: 'ro',
  ru: 'ru rus',
  uk: 'ukr',
});

function wordTable(words: Record<string, string>): ReadonlyMap<string, LanguageCode> {
  return new Map(
    Object.entries(words).flatMap(([code, list]) =>
      list.split(' ').map((entry) => [entry, code as LanguageCode] as const),
    ),
  );
}

const WORD = /pt-br(?![\p{L}\d])|[\p{L}\d]+/giu;
const AUDIO_FORMAT = /^(?:ddp?\d?|e?ac3|aac\d?|dts|truehd|flac|opus|mp[23])$/i;
const DUB = /^(?:dub|dubs|dubbed|dubbing|lek|lektor|mvo|dvo|avo)$/i;
const SUBTITLES = /^(?:subs?|subbed|subtitles?|napisy)$/i;
const JOINED = /^(?:([a-z]+?)(dub|dubbed|lek|subs?)|(dub|lek|sub)([a-z]+))$/i;

// Words that say something about language without naming one. The language engine reads them.
const CLAIMS = [
  /(?<![\p{L}\d])dual(?:[-_. ]{0,2}audio)?(?![\p{L}\d])/giu,
  /(?<![\p{L}\d])multi(?:lang(?:uage)?|[-_. ]?audio|[-_. ]?subs?)?(?![\p{L}\d])/giu,
  /(?<![\p{L}\d])msubs?(?![\p{L}\d])/giu,
  /(?<![\p{L}\d])orig(?:inal)?(?![\p{L}\d])/giu,
  /(?<![\p{L}\d])VO(?![\p{L}\d])/gu,
  // The kinds of translation track on RuTor: "| D, P, L1 |".
  /(?<=\|\s{0,3})[DPLA]\d?(?:\s?,\s?[DPLA]\d?){0,9}(?=\s{0,3}(?:\||$))/gu,
];
// In a German name, DL is two languages and ML more. Elsewhere DL is half of WEB-DL.
const GERMAN_CLAIM = /(?<!WEB[-_. ]?)(?<![\p{L}\d])[DM]L(?![\p{L}\d])/giu;
// In Spanish names, "Castellano - Inglés Subs" lists the audio, then says that there are subtitles.
const SPANISH =
  /(?<![\p{L}\d])(?:castellano|español|catal[aá]n?|català|ingl[eé]s|ing|esp|cat)(?![\p{L}\d])/iu;

const CHINESE_AUDIO = /[国國][语語](?:音[轨軌]|配音)|中文配音/g;
const CHINESE_SUBTITLES = /([简簡繁英日中文双雙语語体體]{1,12})字幕/g;
const CHINESE_LETTERS = wordTable({ 'zh-Hans': '简 簡', 'zh-Hant': '繁', en: '英', ja: '日' });
const CHINESE = 'zh' as LanguageCode;

type Role = 'audio' | 'subtitles';
interface Word {
  text: string;
  start: number;
  end: number;
  code?: LanguageCode;
  role: Role;
  /** It names a language, or says dubbed or subtitled. */
  token: boolean;
}

/** True for a word that names a language, so it can't be the release group. */
export const isLanguageWord = (word: string) =>
  NAMES.has(word.toLowerCase()) ||
  WEAK_NAMES.has(word.toLowerCase()) ||
  CODES.has(word) ||
  WEAK_CODES.has(word) ||
  readJoined(word) !== undefined;

/** Reads what `text`, the part of a name after its title, says about languages. */
export function parseLanguages(text: string): ParsedLanguages {
  const words = readWords(text);
  assignSubtitles(words, text);

  const languages: Record<Role, Set<LanguageCode>> = { audio: new Set(), subtitles: new Set() };
  const tokens: { start: number; text: string }[] = [];
  const addTokens = (pattern: RegExp, read?: (match: RegExpExecArray) => void) => {
    for (const match of text.matchAll(pattern)) {
      tokens.push({ start: match.index, text: match[0] });
      read?.(match);
    }
  };

  for (const word of words) {
    if (word.code !== undefined) languages[word.role].add(word.code);
    if (word.token) tokens.push(word);
  }
  addTokens(CHINESE_AUDIO, () => languages.audio.add(CHINESE));
  addTokens(CHINESE_SUBTITLES, (match) => {
    const codes = Array.from(match[1] ?? '').flatMap((letter) => CHINESE_LETTERS.get(letter) ?? []);
    for (const code of codes.length > 0 ? codes : [CHINESE]) languages.subtitles.add(code);
  });
  for (const claim of CLAIMS) addTokens(claim);
  if (words.some((word) => word.code === 'de')) addTokens(GERMAN_CLAIM);
  tokens.sort((left, right) => left.start - right.start);

  return {
    audioLanguages: [...languages.audio],
    subtitleLanguages: [...languages.subtitles],
    languageTokens: [...new Set(tokens.map((token) => token.text))],
  };
}

function readWords(text: string): Word[] {
  const words = [...text.matchAll(WORD)].map((match): Word => ({
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
    role: 'audio',
    token: false,
  }));

  const weak: [number, LanguageCode][] = [];
  words.forEach((word, index) => {
    // "2xUkr" is two Ukrainian tracks.
    const plain = word.text.replace(/^\dx?(?=\p{L}{3})/iu, '');
    const lower = plain.toLowerCase();
    const next = words[index + 1]?.text ?? '';

    // DTS-ES is a sound format.
    const isFormat = plain === 'ES' && /^dts$/i.test(words[index - 1]?.text ?? '');
    const code = isFormat
      ? undefined
      : (NAMES.get(lower) ??
        CODES.get(plain) ??
        (DUB.test(next) ? COUNTRIES.get(lower) : undefined));
    const joined = lower === 'e' && SUBTITLES.test(next) ? readJoined('esub') : readJoined(plain);
    const unsure = WEAK_NAMES.get(lower) ?? WEAK_CODES.get(plain);
    if (code !== undefined) word.code = code;
    else if (lower === 'vostfr') Object.assign(word, readJoined('frsub'));
    else if (joined !== undefined) Object.assign(word, joined);
    else if (unsure !== undefined) weak.push([index, unsure]);
    word.token = word.code !== undefined || SUBTITLES.test(plain) || DUB.test(plain);
  });

  // Both ways, so that each word of "Esp Cat Ing DTS" finds the next.
  for (const [index, code] of [...weak, ...weak.toReversed()]) {
    const word = words[index];
    const [previous, next] = [words[index - 1], words[index + 1]];
    if (word === undefined) continue;
    if (
      (previous?.code !== undefined && word.start - previous.end <= 3) ||
      (next?.code !== undefined && next.start - word.end <= 3) ||
      (next !== undefined && (AUDIO_FORMAT.test(next.text) || SUBTITLES.test(next.text)))
    ) {
      word.code = code;
      word.token = true;
    }
  }

  // "Spa(Latino)" and "Brazilian Portuguese" are one language, not two.
  words.forEach((word, index) => {
    if (word.code !== 'es-419' && word.code !== 'pt-BR') return;
    for (const other of [words[index - 1], words[index + 1]]) {
      if (other?.code === word.code.slice(0, 2)) other.code = word.code;
    }
  });
  return words;
}

function readJoined(word: string): { code: LanguageCode; role: Role } | undefined {
  const match = JOINED.exec(word);
  const code = JOINED_CODES.get((match?.[1] ?? match?.[4] ?? '').toLowerCase());
  if (code === undefined) return undefined;
  return { code, role: /^sub/i.test(match?.[2] ?? match?.[3] ?? '') ? 'subtitles' : 'audio' };
}

/** Finds the languages that a word such as "Sub" is about: those after it, or else before it. */
function assignSubtitles(words: Word[], text: string): void {
  const spanish = SPANISH.test(text);

  // The languages next to `word` in one direction, up to the first that `gap` doesn't allow.
  const collect = (word: Word, others: Word[], gap: RegExp) => {
    const found: Word[] = [];
    let last = word;
    for (const other of others) {
      const [left, right] = other.start < last.start ? [other, last] : [last, other];
      if (other.code === undefined || !gap.test(text.slice(left.end, right.start))) break;
      found.push(other);
      last = other;
    }
    return found;
  };

  words.forEach((word, index) => {
    if (!SUBTITLES.test(word.text)) return;
    const after = collect(word, words.slice(index + 1, index + 20), /^[\s./+,&()[-]{0,4}$/);
    const before = collect(word, words.slice(Math.max(0, index - 20), index).reverse(), /^[-_. ]$/);

    // In "Eng-Subs Hindi" the dash says where the word belongs.
    const dashBefore = before.length > 0 && text[word.start - 1] === '-' && text[word.end] !== '-';
    const chosen = after.length > 0 && !dashBefore ? after : spanish ? [] : before;
    for (const other of chosen) other.role = 'subtitles';

    // "Lektor i Napisy PL" is a Polish voice-over and Polish subtitles.
    const [voice, and] = words.slice(Math.max(0, index - 2), index);
    if (and !== undefined && /^lektor$/i.test(voice?.text ?? '') && after[0]?.code !== undefined) {
      and.code = after[0].code;
    }
  });
}
