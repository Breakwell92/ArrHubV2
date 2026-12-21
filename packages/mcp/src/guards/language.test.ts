import type { LanguageVerdict, SearchRelease } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { confidentEnough, describeLanguage, languageRefusal } from './language.js';
import type { ReleaseInSearch } from './language.js';

const verdict = (audio: string[], confidence: number, subs: string[] = []) =>
  ({
    audioLanguages: audio,
    subtitleLanguages: subs,
    confidence,
    decidingStage: 'release_name',
    reasons: [],
    signals: [],
    checkedAt: '2026-12-21T10:00:00.000Z',
  }) as unknown as LanguageVerdict;

const found = (
  match: SearchRelease['languageMatch'],
  judged?: LanguageVerdict,
  extra: Partial<ReleaseInSearch> = {},
): ReleaseInSearch => ({
  release: { languageMatch: match } as SearchRelease,
  entry: { meetsRequirements: true } as ReleaseInSearch['entry'] & object,
  ...(judged && { verdict: judged }),
  ...extra,
});

describe('languageRefusal', () => {
  it('refuses what the gate rejected, what is surely wrong, and what is blocklisted', () => {
    const rejected = { releaseId: 'r', code: 'language', reason: 'German audio' } as never;
    expect(languageRefusal(found(undefined, undefined, { rejected }), 0.8)).toMatch(/German/);
    expect(languageRefusal(found('no_match', verdict(['de'], 0.8)), 0.8)).toMatch(/wrong language/);
    const blocked = { releaseId: 'r', code: 'blocklisted', reason: 'x' } as never;
    expect(languageRefusal(found('match', undefined, { rejected: blocked }), 0.8)).toMatch(
      /blocklist/,
    );
  });

  it('lets an unsure wrong language or a match through, to be asked about', () => {
    expect(languageRefusal(found('no_match', verdict(['de'], 0.79)), 0.8)).toBeUndefined();
    expect(languageRefusal(found('match', verdict(['en'], 0.99)), 0.8)).toBeUndefined();
    expect(languageRefusal(found(undefined), 0.8)).toBeUndefined();
  });
});

describe('confidentEnough', () => {
  it('needs "grab when confident", a full match at the threshold, and the profile met', () => {
    const sure = found('match', verdict(['en'], 0.8));
    expect(confidentEnough(sure, 0.8, 'when_confident')).toBe(true);
    expect(confidentEnough(sure, 0.8, 'always_ask')).toBe(false);
    expect(confidentEnough(sure, 0.8, undefined)).toBe(false);
    expect(confidentEnough(found('match', verdict(['en'], 0.79)), 0.8, 'when_confident')).toBe(
      false,
    );
    expect(confidentEnough(found('fallback', verdict(['en'], 1)), 0.8, 'when_confident')).toBe(
      false,
    );
    expect(confidentEnough(found('match'), 0.8, 'when_confident')).toBe(false);
    const short = found('match', verdict(['en'], 1), {
      entry: { meetsRequirements: false } as never,
    });
    expect(confidentEnough(short, 0.8, 'when_confident')).toBe(false);
  });
});

describe('describeLanguage', () => {
  it('puts a verdict in a few words', () => {
    expect(describeLanguage(verdict(['en', 'ja'], 0.857, ['en']))).toBe(
      'audio en, ja; subtitles en (86% sure)',
    );
    expect(describeLanguage(undefined)).toBe('not judged yet');
  });
});
