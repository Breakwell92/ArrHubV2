import type { LanguageSignal, LanguageStage, LanguageVerdict } from '@arrhub/contracts';
import { sameLanguages } from './languages.js';

/**
 * Stages that settle a disagreement, strongest first. The file check reads the file itself, and the
 * AI judge has already seen every earlier signal.
 */
const authorities: readonly LanguageStage[] = ['downloaded_file_check', 'ai_judge'];

/**
 * Merges the signals, in the order their stages ran, into one verdict. Undefined when there are none.
 *
 * The merge rule:
 * 1. A signal naming no audio language has no opinion on audio. Only signals that name one can
 *    decide, unless none does.
 * 2. The file check decides when it has spoken, then the AI judge. Otherwise the most confident
 *    signal decides, and a tie goes to the stage that ran later.
 * 3. The verdict takes the deciding signal's audio and subtitle languages.
 * 4. A signal disagrees when it names other audio languages than the decider. Regions are ignored.
 * 5. Confidence is the decider's. When the decider is not an authority and a signal disagrees, it
 *    drops to `decider × (1 − strongest disagreeing confidence)`. Agreement never raises it,
 *    because stages often repeat the same uploader's label.
 */
export function mergeSignals(
  signals: readonly LanguageSignal[],
  checkedAt: string,
): LanguageVerdict | undefined {
  const decider = pickDecider(signals);
  if (!decider) return undefined;
  const disagreeing = signals.filter((signal) => disagrees(signal, decider));
  const strongest = Math.max(0, ...disagreeing.map((signal) => signal.confidence));
  const confidence = authorities.includes(decider.stage)
    ? decider.confidence
    : decider.confidence * (1 - strongest);
  return {
    audioLanguages: [...decider.audioLanguages],
    subtitleLanguages: [...decider.subtitleLanguages],
    confidence,
    decidingStage: decider.stage,
    reasons: [
      ...decider.reasons,
      ...disagreeing.map(
        (signal) => `${signal.stage} disagrees: audio ${signal.audioLanguages.join(', ')}`,
      ),
    ],
    signals: [...signals],
    checkedAt,
  };
}

/** The stages whose signals name other audio languages than the verdict. */
export function disagreeingStages(verdict: LanguageVerdict): LanguageStage[] {
  return verdict.signals
    .filter((signal) => disagrees(signal, verdict))
    .map((signal) => signal.stage);
}

function pickDecider(signals: readonly LanguageSignal[]): LanguageSignal | undefined {
  const withAudio = signals.filter((signal) => signal.audioLanguages.length > 0);
  const candidates = withAudio.length > 0 ? withAudio : signals;
  for (const stage of authorities) {
    const found = candidates.findLast((signal) => signal.stage === stage);
    if (found) return found;
  }
  // Later signals win ties.
  return candidates.reduce<LanguageSignal | undefined>(
    (best, signal) => (!best || signal.confidence >= best.confidence ? signal : best),
    undefined,
  );
}

function disagrees(
  signal: LanguageSignal,
  decider: Pick<LanguageSignal, 'audioLanguages'>,
): boolean {
  return (
    signal.audioLanguages.length > 0 &&
    decider.audioLanguages.length > 0 &&
    !sameLanguages(signal.audioLanguages, decider.audioLanguages)
  );
}
