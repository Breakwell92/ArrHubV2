import type { LanguageSignal, LanguageStage, LanguageVerdict } from '@arrhub/contracts';

/** Test data for the language verdict components. */
export const signal = (
  stage: LanguageStage,
  audio: string[],
  subtitles: string[],
  confidence: number,
  reason: string,
  evidence?: string,
): LanguageSignal => ({
  stage,
  audioLanguages: audio as LanguageSignal['audioLanguages'],
  subtitleLanguages: subtitles as LanguageSignal['subtitleLanguages'],
  confidence,
  reasons: [reason],
  ...(evidence !== undefined && { evidence }),
  checkedAt: '2026-12-20T11:00:00.000Z',
});

/** A verdict decided by the last of its signals. */
export const verdictOf = (...signals: LanguageSignal[]): LanguageVerdict => {
  const deciding = signals.at(-1);
  if (!deciding) throw new Error('a verdict needs a signal');
  return {
    audioLanguages: deciding.audioLanguages,
    subtitleLanguages: deciding.subtitleLanguages,
    confidence: deciding.confidence,
    decidingStage: deciding.stage,
    reasons: deciding.reasons,
    signals,
    checkedAt: deciding.checkedAt,
  };
};

export const dualAudio = verdictOf(
  signal('release_name', ['en', 'ja'], ['en'], 0.8, 'The name says Dual-Audio', 'Dual-Audio'),
  signal('indexer_metadata', ['en', 'ja'], ['en'], 0.94, 'The details page lists both'),
);

export const unsure = verdictOf(
  signal('release_name', ['en', 'ja'], [], 0.45, 'The name says Dual-Audio'),
  signal('file_list', ['ja'], ['en'], 0.55, 'One video file', 'Frieren - 06.mkv'),
  signal('ai_judge', ['ja'], ['en'], 0.62, 'Most likely Japanese audio'),
);
