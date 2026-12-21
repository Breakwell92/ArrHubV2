import type { LanguagePreference, LanguageSettings, MediaType } from '@arrhub/contracts';

/** In the order they are offered, strictest first. */
export const languagePreferences: readonly LanguagePreference[] = [
  'english_required',
  'english_preferred',
  'original_preferred',
  'any',
];

export const preferenceLabels: Record<LanguagePreference, string> = {
  english_required: 'English required',
  english_preferred: 'English preferred',
  original_preferred: 'Original preferred',
  any: 'Any language',
};

export const preferenceExplanations: Record<LanguagePreference, string> = {
  english_required: 'Only grab releases with English audio.',
  english_preferred: 'Grab English audio when there is some, else the original with subtitles.',
  original_preferred: 'Grab the original audio, with subtitles, over a dub.',
  any: "Don't mind the audio language.",
};

/**
 * The preference a title without its own follows. The same rule as the server's, in
 * `@arrhub/language`: anime has its own default, everything else takes the library's.
 */
export const defaultPreferenceFor = (
  mediaType: MediaType,
  settings: LanguageSettings,
): LanguagePreference => (mediaType === 'anime' ? settings.animeDefault : settings.libraryDefault);
