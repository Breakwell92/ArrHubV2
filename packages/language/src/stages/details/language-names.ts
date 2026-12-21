import { LanguageCodeSchema, type LanguageCode } from '@arrhub/contracts';

// Language names as indexers write them, in English, the language itself, or Russian for rutor.
const names: Readonly<Record<string, string>> = {
  english: 'en',
  eng: 'en',
  английский: 'en',
  английские: 'en',
  английская: 'en',
  japanese: 'ja',
  jap: 'ja',
  jpn: 'ja',
  jp: 'ja',
  日本語: 'ja',
  японский: 'ja',
  японские: 'ja',
  chinese: 'zh',
  mandarin: 'zh',
  cantonese: 'zh',
  chi: 'zh',
  zho: 'zh',
  chs: 'zh',
  cht: 'zh',
  中文: 'zh',
  korean: 'ko',
  kor: 'ko',
  한국어: 'ko',
  french: 'fr',
  fre: 'fr',
  fra: 'fr',
  français: 'fr',
  german: 'de',
  ger: 'de',
  deu: 'de',
  deutsch: 'de',
  spanish: 'es',
  spa: 'es',
  español: 'es',
  castilian: 'es',
  latino: 'es',
  portuguese: 'pt',
  por: 'pt',
  português: 'pt',
  italian: 'it',
  ita: 'it',
  italiano: 'it',
  russian: 'ru',
  rus: 'ru',
  русский: 'ru',
  русские: 'ru',
  русская: 'ru',
  ukrainian: 'uk',
  ukr: 'uk',
  украинский: 'uk',
  polish: 'pl',
  pol: 'pl',
  arabic: 'ar',
  ara: 'ar',
  hindi: 'hi',
  hin: 'hi',
  thai: 'th',
  tha: 'th',
  vietnamese: 'vi',
  vie: 'vi',
  indonesian: 'id',
  dutch: 'nl',
  dut: 'nl',
  nld: 'nl',
  swedish: 'sv',
  swe: 'sv',
  norwegian: 'no',
  danish: 'da',
  finnish: 'fi',
  turkish: 'tr',
  tur: 'tr',
  czech: 'cs',
  cze: 'cs',
  hungarian: 'hu',
  hun: 'hu',
  greek: 'el',
  gre: 'el',
  hebrew: 'he',
  heb: 'he',
  malay: 'ms',
  tagalog: 'tl',
  filipino: 'tl',
};

// Two-letter codes only count when they stand alone, as in "Audio: ja, en", since "it" and "no" are
// also words.
const codes = new Set(Object.values(names));

const separators = /\s*[,;|/&+]\s*|\s+(?:and|и)\s+/iu;

/**
 * The languages a list such as "Japanese (AAC 2.0), English 5.1" names, in order and without
 * repeats. Words it doesn't know are skipped.
 */
export function readLanguageList(text: string): LanguageCode[] {
  const found: string[] = [];
  for (const item of text.split(separators)) {
    const whole = readLanguage(item);
    if (whole) {
      found.push(whole);
      continue;
    }
    for (const word of item.toLowerCase().split(/[^\p{L}]+/u)) {
      const code = names[word];
      if (code) found.push(code);
    }
  }
  return toCodes(found);
}

/** The code for one language name or code, such as "English" or "en-GB". */
function readLanguage(text: string): string | undefined {
  const trimmed = text.trim().toLowerCase();
  if (names[trimmed]) return names[trimmed];
  const base = /^([a-z]{2})(?:[-_][a-z]{2,4})?$/.exec(trimmed)?.[1];
  return base !== undefined && codes.has(base) ? base : undefined;
}

export function toCodes(values: readonly string[]): LanguageCode[] {
  return [...new Set(values)].map((value) => LanguageCodeSchema.parse(value));
}
