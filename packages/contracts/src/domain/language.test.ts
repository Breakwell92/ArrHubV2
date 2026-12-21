import { describe, expect, it } from 'vitest';
import {
  LanguageCodeSchema,
  LanguagePreferenceSchema,
  LanguageSignalSchema,
  LanguageStageSchema,
  LanguageVerdictSchema,
  UniqueLanguageCodesSchema,
} from './language.js';

const now = '2026-01-02T03:04:05Z';

const signal = {
  stage: 'release_name',
  audioLanguages: ['en'],
  subtitleLanguages: ['en'],
  confidence: 0.8,
  reasons: ['tag found in release name'],
  checkedAt: now,
};

const verdict = {
  audioLanguages: ['en'],
  subtitleLanguages: ['en'],
  confidence: 0.8,
  decidingStage: 'release_name',
  reasons: ['tag found in release name'],
  signals: [signal],
  checkedAt: now,
};

describe('LanguageCodeSchema', () => {
  it('accepts BCP 47 tags', () => {
    for (const value of ['en', 'eng', 'en-US', 'pt-BR', 'zh-Hans']) {
      expect(LanguageCodeSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects garbage such as banana!!', () => {
    expect(LanguageCodeSchema.safeParse('banana!!').success).toBe(false);
    expect(LanguageCodeSchema.safeParse('EN').success).toBe(false);
    expect(LanguageCodeSchema.safeParse('english').success).toBe(false);
  });
});

describe('UniqueLanguageCodesSchema', () => {
  it('accepts unique language codes', () => {
    expect(UniqueLanguageCodesSchema.safeParse(['en', 'ja']).success).toBe(true);
  });
  it('rejects duplicates and invalid codes', () => {
    expect(UniqueLanguageCodesSchema.safeParse(['en', 'en']).success).toBe(false);
    expect(UniqueLanguageCodesSchema.safeParse(['banana!!']).success).toBe(false);
  });
});

describe('LanguagePreferenceSchema', () => {
  it('accepts the four preferences as plain strings', () => {
    for (const value of [
      'english_required',
      'english_preferred',
      'original_preferred',
      'any',
    ] as const) {
      expect(LanguagePreferenceSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects unknown preferences', () => {
    expect(LanguagePreferenceSchema.safeParse('english_only').success).toBe(false);
  });
});

describe('LanguageStageSchema', () => {
  it('accepts all five stages', () => {
    for (const value of [
      'release_name',
      'indexer_metadata',
      'file_list',
      'ai_judge',
      'downloaded_file_check',
    ] as const) {
      expect(LanguageStageSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects other stage names', () => {
    expect(LanguageStageSchema.safeParse('torrent_page').success).toBe(false);
  });
});

describe('LanguageSignalSchema', () => {
  it('accepts a signal', () => {
    expect(LanguageSignalSchema.safeParse(signal).success).toBe(true);
  });
  it('rejects invalid language lists and confidence', () => {
    expect(
      LanguageSignalSchema.safeParse({ ...signal, audioLanguages: ['banana!!'] }).success,
    ).toBe(false);
    expect(
      LanguageSignalSchema.safeParse({ ...signal, subtitleLanguages: ['en', 'en'] }).success,
    ).toBe(false);
    expect(LanguageSignalSchema.safeParse({ ...signal, confidence: 1.5 }).success).toBe(false);
  });
});

describe('LanguageVerdictSchema', () => {
  it('accepts a verdict', () => {
    expect(LanguageVerdictSchema.safeParse(verdict).success).toBe(true);
  });
  it('rejects invalid language lists', () => {
    expect(LanguageVerdictSchema.safeParse({ ...verdict, audioLanguages: ['xx!!'] }).success).toBe(
      false,
    );
    expect(
      LanguageVerdictSchema.safeParse({ ...verdict, subtitleLanguages: ['en', 'en'] }).success,
    ).toBe(false);
  });
  it('marks a verdict that waits on the AI judge with aiPending: true only', () => {
    expect(LanguageVerdictSchema.safeParse({ ...verdict, aiPending: true }).success).toBe(true);
    expect(LanguageVerdictSchema.safeParse({ ...verdict, aiPending: false }).success).toBe(false);
  });
});
