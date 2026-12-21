import { LanguageCodeSchema } from '@arrhub/contracts';
import type { LanguagePreference } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { matchesPreference } from './preference-match.js';

const languages = (audio: string[], subtitles: string[] = []) => ({
  audioLanguages: audio.map((code) => LanguageCodeSchema.parse(code)),
  subtitleLanguages: subtitles.map((code) => LanguageCodeSchema.parse(code)),
});
const ja = LanguageCodeSchema.parse('ja');
const en = LanguageCodeSchema.parse('en');

describe('matchesPreference', () => {
  const cases: [LanguagePreference, string[], string[], string][] = [
    ['english_required', ['en'], [], 'match'],
    ['english_required', ['ja', 'en'], ['en'], 'match'],
    ['english_required', ['ja'], ['en'], 'no_match'],
    ['english_preferred', ['en-GB'], [], 'match'],
    ['english_preferred', ['ja'], ['en'], 'fallback'],
    ['english_preferred', ['ja'], [], 'no_match'],
    ['english_preferred', ['fr'], ['en'], 'no_match'],
    ['original_preferred', ['ja'], ['en'], 'match'],
    ['original_preferred', ['ja', 'en'], ['en'], 'match'],
    ['original_preferred', ['ja', 'en'], [], 'fallback'],
    ['original_preferred', ['ja'], [], 'no_match'],
    ['original_preferred', ['en'], ['en'], 'no_match'],
    ['any', [], [], 'match'],
    ['any', ['fr'], [], 'match'],
  ];

  it.each(cases)('%s with audio %j and subtitles %j is %s', (preference, audio, subs, expected) => {
    expect(matchesPreference(languages(audio, subs), preference, ja)).toBe(expected);
  });

  it('counts any audio other than English as original when the original is unknown', () => {
    expect(matchesPreference(languages(['fr'], ['en']), 'original_preferred')).toBe('match');
    expect(matchesPreference(languages(['fr'], ['en']), 'english_preferred')).toBe('fallback');
    expect(matchesPreference(languages(['en'], ['en']), 'original_preferred')).toBe('no_match');
  });

  it('needs no subtitles for original English audio', () => {
    expect(matchesPreference(languages(['en']), 'original_preferred', en)).toBe('match');
  });
});
