import { expect, it } from 'vitest';
import { defaultPreferenceFor, languagePreferences, preferenceExplanations } from './preferences';

const settings = {
  libraryDefault: 'any',
  animeDefault: 'english_preferred',
  confidenceThreshold: 0.8,
} as const;

it('gives anime its own default, and everything else the library default', () => {
  expect(defaultPreferenceFor('anime', settings)).toBe('english_preferred');
  expect(defaultPreferenceFor('film', settings)).toBe('any');
  expect(defaultPreferenceFor('series', settings)).toBe('any');
});

it('explains every preference in one short sentence', () => {
  for (const preference of languagePreferences) {
    const explanation = preferenceExplanations[preference];
    expect(explanation).toMatch(/^[A-Z].*\.$/);
    expect(explanation.length).toBeLessThan(80);
  }
});
