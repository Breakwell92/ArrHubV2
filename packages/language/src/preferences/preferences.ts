import type { LanguagePreference, LanguageSettings, MediaType, Title } from '@arrhub/contracts';

/**
 * The defaults until the settings are saved. Anime prefers an English dub, with original audio and
 * English subtitles as the backup, as decided on 20 Dec 2026. Everything else takes any language.
 */
export const defaultLanguageSettings: LanguageSettings = {
  libraryDefault: 'any',
  animeDefault: 'english_preferred',
  confidenceThreshold: 0.8,
};

/** The preference a new title of this type gets when none is given. */
export const defaultPreference = (
  mediaType: MediaType,
  settings: LanguageSettings = defaultLanguageSettings,
): LanguagePreference => (mediaType === 'anime' ? settings.animeDefault : settings.libraryDefault);

/** The title's own preference, else the default for its type. */
export const effectivePreference = (
  title: Pick<Title, 'mediaType' | 'languagePreference'>,
  settings: LanguageSettings = defaultLanguageSettings,
): LanguagePreference => title.languagePreference ?? defaultPreference(title.mediaType, settings);
