import type { LanguageCode, LanguagePreference, LanguageVerdict } from '@arrhub/contracts';
import { defaultConfidenceThreshold } from '../pipeline/pipeline.js';
import { matchesPreference } from './preference-match.js';
import type { PreferenceMatch } from './preference-match.js';

/** `grab` automatically, `hold` for Needs attention, or `skip` as the wrong language. */
export type LanguageAction = 'grab' | 'hold' | 'skip';

export interface LanguageDecision {
  action: LanguageAction;
  match: PreferenceMatch;
}

export interface DecisionOptions {
  /** The confidence setting. Defaults to 0.8. */
  threshold?: number | undefined;
  originalLanguage?: LanguageCode | undefined;
}

/**
 * The plan's decision policy. Below the threshold the release is held, whatever it seems to be.
 * At or above it, a match or a fallback is grabbed and anything else skipped. Which of several
 * acceptable releases to prefer is for search to rank. `any` never holds.
 */
export function decide(
  verdict: Pick<LanguageVerdict, 'audioLanguages' | 'subtitleLanguages' | 'confidence'>,
  preference: LanguagePreference,
  options: DecisionOptions = {},
): LanguageDecision {
  const match = matchesPreference(verdict, preference, options.originalLanguage);
  const threshold = options.threshold ?? defaultConfidenceThreshold;
  if (preference !== 'any' && verdict.confidence < threshold) return { action: 'hold', match };
  return { action: match === 'no_match' ? 'skip' : 'grab', match };
}
