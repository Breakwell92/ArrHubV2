// Language engine: five stages, verdicts and reputation.
export { defaultConfidenceThreshold, LanguagePipeline } from './pipeline/pipeline.js';
export type {
  JudgeContext,
  LanguageExplanation,
  LanguagePipelineOptions,
  VerdictStore,
} from './pipeline/pipeline.js';
export { decide } from './preference-match/decision.js';
export type {
  DecisionOptions,
  LanguageAction,
  LanguageDecision,
} from './preference-match/decision.js';
export { matchesPreference } from './preference-match/preference-match.js';
export type { PreferenceMatch, VerdictLanguages } from './preference-match/preference-match.js';
export { disagreeingStages, mergeSignals } from './verdict/merge.js';
export * from './preferences/index.js';
export { IndexerMetadataStage } from './stages/details/details-stage.js';
export type {
  DetailsProvider,
  IndexerMetadataStageOptions,
} from './stages/details/details-stage.js';
export * from './stages/name/index.js';
export * from './stages/ai/index.js';
export * from './stages/games/index.js';
export * from './stages/filelist/index.js';
export * from './stages/postcheck/index.js';
export * from './reputation/index.js';
export * from './library-scan/index.js';
