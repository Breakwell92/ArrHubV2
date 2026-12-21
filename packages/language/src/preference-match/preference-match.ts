import type { LanguageCode, LanguagePreference, LanguageVerdict } from '@arrhub/contracts';
import { baseLanguage, hasLanguage } from '../verdict/languages.js';

export type PreferenceMatch = 'match' | 'fallback' | 'no_match';

export type VerdictLanguages = Pick<LanguageVerdict, 'audioLanguages' | 'subtitleLanguages'>;

/**
 * Whether the languages meet a preference, from the plan's table:
 *
 * | Preference         | Match                                | Fallback                             |
 * | ------------------ | ------------------------------------ | ------------------------------------ |
 * | english_required   | English audio                        | none                                 |
 * | english_preferred  | English audio                        | original audio and English subtitles |
 * | original_preferred | original audio and English subtitles | dual audio: original and English     |
 * | any                | anything                             | -                                    |
 *
 * Without the title's original language, any audio other than English counts as original. When the
 * original language is English, English audio needs no subtitles.
 */
export function matchesPreference(
  verdict: VerdictLanguages,
  preference: LanguagePreference,
  originalLanguage?: LanguageCode,
): PreferenceMatch {
  const { audioLanguages: audio, subtitleLanguages: subtitles } = verdict;
  const englishAudio = hasLanguage(audio, 'en');
  const englishSubtitles = hasLanguage(subtitles, 'en');
  const originalAudio = originalLanguage
    ? hasLanguage(audio, originalLanguage)
    : audio.some((code) => baseLanguage(code) !== 'en');
  const originalIsEnglish =
    originalLanguage !== undefined && baseLanguage(originalLanguage) === 'en';

  switch (preference) {
    case 'any':
      return 'match';
    case 'english_required':
      return englishAudio ? 'match' : 'no_match';
    case 'english_preferred':
      if (englishAudio) return 'match';
      return originalAudio && englishSubtitles ? 'fallback' : 'no_match';
    case 'original_preferred':
      if (originalAudio && (englishSubtitles || originalIsEnglish)) return 'match';
      return originalAudio && englishAudio ? 'fallback' : 'no_match';
  }
}
