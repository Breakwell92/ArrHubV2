import { describe, expect, it } from 'vitest';
import { needsEnglishSubtitles } from './need.js';

const japanese = { audioLanguages: ['ja'], hasEnglishSubtitles: false };

describe('needsEnglishSubtitles', () => {
  it('asks for them when the preference takes original audio with English subtitles', () => {
    expect(needsEnglishSubtitles({ preference: 'english_preferred', ...japanese })).toBe(true);
    expect(needsEnglishSubtitles({ preference: 'original_preferred', ...japanese })).toBe(true);
  });

  it("doesn't for preferences that never take them", () => {
    expect(needsEnglishSubtitles({ preference: 'any', ...japanese })).toBe(false);
    expect(needsEnglishSubtitles({ preference: 'english_required', ...japanese })).toBe(false);
  });

  it("doesn't when there is English audio, English subtitles, or no audio known", () => {
    const preference = 'original_preferred';
    expect(
      needsEnglishSubtitles({ preference, ...japanese, audioLanguages: ['ja', 'en-US'] }),
    ).toBe(false);
    expect(needsEnglishSubtitles({ preference, ...japanese, hasEnglishSubtitles: true })).toBe(
      false,
    );
    expect(needsEnglishSubtitles({ preference, ...japanese, audioLanguages: [] })).toBe(false);
  });

  it("doesn't for a title whose original language is English", () => {
    expect(
      needsEnglishSubtitles({
        preference: 'original_preferred',
        originalLanguage: 'en',
        ...japanese,
      }),
    ).toBe(false);
  });
});
