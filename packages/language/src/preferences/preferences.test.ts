import { describe, expect, it } from 'vitest';
import { defaultLanguageSettings, defaultPreference, effectivePreference } from './preferences.js';

const settings = {
  libraryDefault: 'english_required',
  animeDefault: 'original_preferred',
  confidenceThreshold: 0.9,
} as const;

describe('language preference defaults', () => {
  it('starts with Any for the library and English preferred for anime', () => {
    expect(defaultLanguageSettings).toEqual({
      libraryDefault: 'any',
      animeDefault: 'english_preferred',
      confidenceThreshold: 0.8,
    });
    expect(defaultPreference('film')).toBe('any');
    expect(defaultPreference('series')).toBe('any');
    expect(defaultPreference('anime')).toBe('english_preferred');
  });

  it('takes the anime default for anime and the library default for the rest', () => {
    expect(defaultPreference('anime', settings)).toBe('original_preferred');
    expect(defaultPreference('film', settings)).toBe('english_required');
  });

  it("prefers the title's own preference to the default", () => {
    const film = { mediaType: 'film', languagePreference: 'original_preferred' } as const;
    expect(effectivePreference(film, settings)).toBe('original_preferred');
    expect(effectivePreference({ mediaType: 'anime' }, settings)).toBe('original_preferred');
    expect(effectivePreference({ mediaType: 'series' })).toBe('any');
  });
});
