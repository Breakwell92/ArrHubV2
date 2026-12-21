import type { LanguagePreference } from '@arrhub/contracts';
import type { ArrCustomFormat, ArrQualityProfile } from './arr.js';

/**
 * ArrHub v1 had no language setting per title. To get a dub it made a "Language: French" custom
 * format that requires French, and a copy of a profile named "HD-1080p [French]" that scores it.
 * Such a copy is the base profile plus a language.
 */
export interface ProfileLanguage {
  baseName: string;
  language?: string;
}

const clonePattern = /^(.+) \[([^\]]+)\]$/;

/** The profile a v1 copy was made from, and its language. Any other profile is its own base. */
export const profileLanguage = (
  profile: ArrQualityProfile,
  customFormats: readonly ArrCustomFormat[],
): ProfileLanguage => {
  const [, baseName, language] = clonePattern.exec(profile.name) ?? [];
  if (baseName === undefined || language === undefined) return { baseName: profile.name };
  const formatName = `language: ${language}`.toLowerCase();
  const scored = profile.formatItems.some((item) => {
    const name = item.name ?? customFormats.find(({ id }) => id === item.format)?.name;
    return item.score > 0 && name?.toLowerCase() === formatName;
  });
  return scored ? { baseName, language } : { baseName: profile.name };
};

/**
 * V2 has no preference for one particular language. English is `english_required`, as the v1
 * format required it. The title's own language is `original_preferred`. Others have no match.
 */
export const languagePreference = (
  language: string,
  originalLanguage: string | undefined,
): LanguagePreference | undefined => {
  const wanted = language.toLowerCase();
  if (wanted === 'english') return 'english_required';
  if (wanted === originalLanguage?.toLowerCase()) return 'original_preferred';
  return undefined;
};
