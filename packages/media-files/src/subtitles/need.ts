import type { LanguagePreference } from '@arrhub/contracts';

const base = (code: string) => code.split('-')[0]?.toLowerCase();
const english = (codes: readonly string[]) => codes.some((code) => base(code) === 'en');

export interface SubtitleNeedInput {
  preference: LanguagePreference;
  /** The title's original language, if known. */
  originalLanguage?: string;
  /** The file's audio languages. */
  audioLanguages: readonly string[];
  /** Whether English subtitles are inside the file or beside it. */
  hasEnglishSubtitles: boolean;
}

/**
 * Whether a file should get English subtitles: its title's preference takes original audio with
 * English subtitles (`english_preferred` as its fallback, `original_preferred` as its match), the
 * file has audio but none of it English, and it has no English subtitles yet. A title in English
 * needs none. `any` and `english_required` never ask for them.
 */
export const needsEnglishSubtitles = ({
  preference,
  originalLanguage,
  audioLanguages,
  hasEnglishSubtitles,
}: SubtitleNeedInput): boolean => {
  if (preference !== 'english_preferred' && preference !== 'original_preferred') return false;
  if (hasEnglishSubtitles) return false;
  if (originalLanguage !== undefined && base(originalLanguage) === 'en') return false;
  return audioLanguages.length > 0 && !english(audioLanguages);
};
