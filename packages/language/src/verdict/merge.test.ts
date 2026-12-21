import { LanguageSignalSchema } from '@arrhub/contracts';
import type { LanguageSignal, LanguageStage } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { disagreeingStages, mergeSignals } from './merge.js';

const at = '2026-12-21T10:00:00.000Z';

function signal(
  stage: LanguageStage,
  audio: string[],
  confidence: number,
  subtitles: string[] = [],
): LanguageSignal {
  return LanguageSignalSchema.parse({
    stage,
    audioLanguages: audio,
    subtitleLanguages: subtitles,
    confidence,
    reasons: [`${stage} says ${audio.join('+') || 'nothing'}`],
    checkedAt: at,
  });
}

describe('mergeSignals', () => {
  it('has no verdict without signals', () => {
    expect(mergeSignals([], at)).toBeUndefined();
  });

  it('takes the most confident signal when all agree, without raising its confidence', () => {
    const verdict = mergeSignals(
      [signal('release_name', ['ja', 'en'], 0.6, ['en']), signal('file_list', ['en', 'ja'], 0.7)],
      at,
    );
    expect(verdict).toMatchObject({
      audioLanguages: ['en', 'ja'],
      subtitleLanguages: [],
      confidence: 0.7,
      decidingStage: 'file_list',
      reasons: ['file_list says en+ja'],
      checkedAt: at,
    });
    expect(verdict?.signals).toHaveLength(2);
  });

  it('gives a tie to the stage that ran later', () => {
    const verdict = mergeSignals(
      [signal('release_name', ['ja'], 0.7), signal('indexer_metadata', ['ja'], 0.7)],
      at,
    );
    expect(verdict?.decidingStage).toBe('indexer_metadata');
  });

  it('lowers confidence by the strongest disagreeing signal', () => {
    const verdict = mergeSignals(
      [
        signal('release_name', ['en'], 0.3),
        signal('indexer_metadata', ['ja'], 0.9),
        signal('file_list', ['ja', 'en'], 0.5),
      ],
      at,
    );
    expect(verdict?.decidingStage).toBe('indexer_metadata');
    expect(verdict?.confidence).toBeCloseTo(0.9 * (1 - 0.5));
    expect(verdict?.reasons).toEqual([
      'indexer_metadata says ja',
      'release_name disagrees: audio en',
      'file_list disagrees: audio ja, en',
    ]);
    expect(verdict && disagreeingStages(verdict)).toEqual(['release_name', 'file_list']);
  });

  it('lets the AI judge settle a disagreement with its own confidence', () => {
    const verdict = mergeSignals(
      [
        signal('release_name', ['en'], 0.9),
        signal('indexer_metadata', ['ja'], 0.6),
        signal('ai_judge', ['ja'], 0.85),
      ],
      at,
    );
    expect(verdict).toMatchObject({ decidingStage: 'ai_judge', confidence: 0.85 });
    expect(verdict?.audioLanguages).toEqual(['ja']);
  });

  it('lets the downloaded file overrule the AI judge', () => {
    const verdict = mergeSignals(
      [signal('ai_judge', ['en'], 0.95), signal('downloaded_file_check', ['ja'], 0.7)],
      at,
    );
    expect(verdict).toMatchObject({ decidingStage: 'downloaded_file_check', confidence: 0.7 });
  });

  it('ignores signals without audio languages when another names some', () => {
    const verdict = mergeSignals(
      [signal('release_name', [], 0.95, ['en']), signal('indexer_metadata', ['ja'], 0.6)],
      at,
    );
    expect(verdict).toMatchObject({ decidingStage: 'indexer_metadata', confidence: 0.6 });
  });

  it('falls back to a subtitle-only signal when none names audio', () => {
    const verdict = mergeSignals([signal('release_name', [], 0.5, ['en'])], at);
    expect(verdict).toMatchObject({ audioLanguages: [], subtitleLanguages: ['en'] });
  });

  it('treats regional tags as the same language', () => {
    const verdict = mergeSignals(
      [signal('release_name', ['en-US'], 0.9), signal('file_list', ['en'], 0.5)],
      at,
    );
    expect(verdict?.confidence).toBe(0.9);
  });
});
