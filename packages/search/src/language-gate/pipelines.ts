// The two language pipelines the gate uses: one while searching, one at grab.
import type { LanguageStagePlugin, LanguageVerdict } from '@arrhub/contracts';
import { defaultConfidenceThreshold, disagreeingStages, LanguagePipeline } from '@arrhub/language';
import type { VerdictStore } from '@arrhub/language';

/**
 * Stages at this cost tier or above wait on a torrent or call a model: the file list (2), the AI
 * judge (3) and the downloaded file check (4). They run at grab only, for the chosen release.
 */
export const grabTier = 2;

export interface LanguagePipelinesOptions {
  /** Every language stage, in any order. */
  stages: readonly LanguageStagePlugin[];
  store: VerdictStore;
  /** The confidence setting, read on every judgement. */
  threshold?: () => number | undefined;
  now?: () => Date;
}

/**
 * `search` runs the stages below `grabTier`. `grab` runs them all, and sees a stored verdict only
 * when it is sure, since the pipeline runs no stage once a verdict is stored: an unsure one is
 * judged again, so the grab stages can run. The cheaper stages keep their own caches. The one
 * exception is a verdict waiting on the AI judge (`aiPending`). The grab stages already ran for it,
 * so `grab` sees it and the pipeline asks only the judge again.
 */
export const languagePipelines = (
  options: LanguagePipelinesOptions,
): { search: LanguagePipeline; grab: LanguagePipeline } => {
  const { stages, store, threshold = () => undefined } = options;
  const common = { threshold, ...(options.now && { now: options.now }) };
  const sure = (verdict: LanguageVerdict) =>
    verdict.confidence >= (threshold() ?? defaultConfidenceThreshold) &&
    disagreeingStages(verdict).length === 0;
  const sureOnly: VerdictStore = {
    getVerdict: (id) => {
      const verdict = store.getVerdict(id);
      return verdict && (sure(verdict) || verdict.aiPending) ? verdict : undefined;
    },
    saveVerdict: (id, verdict) => store.saveVerdict(id, verdict),
  };
  return {
    search: new LanguagePipeline({
      ...common,
      stages: stages.filter(({ costTier }) => costTier < grabTier),
      store,
    }),
    grab: new LanguagePipeline({ ...common, stages, store: sureOnly }),
  };
};
