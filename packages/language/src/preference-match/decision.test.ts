import { LanguageCodeSchema } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { decide } from './decision.js';

const verdict = (audio: string[], confidence: number, subtitles: string[] = []) => ({
  audioLanguages: audio.map((code) => LanguageCodeSchema.parse(code)),
  subtitleLanguages: subtitles.map((code) => LanguageCodeSchema.parse(code)),
  confidence,
});

describe('decide', () => {
  it('grabs a confident match or fallback', () => {
    expect(decide(verdict(['en'], 0.8), 'english_required')).toEqual({
      action: 'grab',
      match: 'match',
    });
    expect(decide(verdict(['ja'], 0.9, ['en']), 'english_preferred')).toEqual({
      action: 'grab',
      match: 'fallback',
    });
  });

  it('skips a confident wrong language', () => {
    expect(decide(verdict(['ja'], 0.95), 'english_required')).toEqual({
      action: 'skip',
      match: 'no_match',
    });
  });

  it('holds anything below the threshold', () => {
    expect(decide(verdict(['en'], 0.79), 'english_required').action).toBe('hold');
    expect(decide(verdict(['ja'], 0.5), 'english_required').action).toBe('hold');
  });

  it('uses the threshold setting', () => {
    expect(decide(verdict(['en'], 0.6), 'english_required', { threshold: 0.5 }).action).toBe(
      'grab',
    );
    expect(decide(verdict(['en'], 0.85), 'english_required', { threshold: 0.9 }).action).toBe(
      'hold',
    );
  });

  it('never holds a release for any language', () => {
    expect(decide(verdict([], 0), 'any')).toEqual({ action: 'grab', match: 'match' });
  });
});
