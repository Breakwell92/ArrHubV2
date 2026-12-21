import { LanguageSignalSchema, PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  LanguageFindings,
  LanguageSignal,
  LanguageStage,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageVerdict,
  ReleaseId,
} from '@arrhub/contracts';
import { disagreeingStages, mergeSignals } from '../verdict/merge.js';

/** The plan's starting point for `LanguageSettings.confidenceThreshold`. */
export const defaultConfidenceThreshold = 0.8;

/**
 * Where verdicts are kept, one per release. The database's `ReleaseRepository` is one. A release is
 * stored once per info hash, so this caches per info hash too.
 */
export interface VerdictStore {
  getVerdict(id: ReleaseId): LanguageVerdict | undefined;
  /** False when the release isn't stored, so nothing was cached. */
  saveVerdict(id: ReleaseId, verdict: LanguageVerdict): boolean;
}

/** What the caller knows. The pipeline adds the signals and findings as stages run. */
export type JudgeContext = Omit<LanguageStageContext, 'signals' | 'findings'>;

export interface LanguagePipelineOptions {
  stages: readonly LanguageStagePlugin[];
  store: VerdictStore;
  /** Read on every judgement, so a changed setting applies at once. */
  threshold?: () => number | undefined;
  now?: () => Date;
}

export interface LanguageExplanation {
  verdict: LanguageVerdict;
  /** Every signal behind the verdict, in the order their stages ran. */
  signals: LanguageSignal[];
  /** Stages whose signal names other audio languages than the verdict. */
  disagreeing: LanguageStage[];
}

const postDownloadStage: LanguageStage = 'downloaded_file_check';

/**
 * Runs the language stages cheapest first and merges what they say into one cached verdict.
 *
 * - Before download, a stage runs only while the verdict is below the threshold or the signals
 *   disagree. So the AI judge, at its cost tier, runs only when the cheaper stages are unsure.
 * - A cached verdict is final: no stage that ran before runs again. The post-download check is the
 *   one exception, as it runs once the files are there, whatever the confidence.
 * - A stage that throws `PluginError` says nothing. If one did and the AI judge gave no answer, the
 *   verdict is returned but not cached, so the next judgement tries again.
 */
export class LanguagePipeline {
  readonly #stages: readonly LanguageStagePlugin[];
  readonly #store: VerdictStore;
  readonly #threshold: () => number | undefined;
  readonly #now: () => Date;
  readonly #running = new Map<ReleaseId, Promise<LanguageVerdict | undefined>>();

  constructor(options: LanguagePipelineOptions) {
    const ids = options.stages.map((stage) => stage.id);
    const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
    if (duplicate) throw new Error(`Two language stages have the id ${duplicate}`);
    // Stable, so stages on the same tier keep the order they were given in.
    this.#stages = [...options.stages].sort((a, b) => a.costTier - b.costTier);
    this.#store = options.store;
    this.#threshold = options.threshold ?? (() => undefined);
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * The release's verdict, or undefined when no stage could say anything. A judgement already
   * running for the same release is shared, so its stages don't run twice.
   */
  judge(
    release: LanguageStageRelease,
    context: JudgeContext,
    options?: CallOptions,
  ): Promise<LanguageVerdict | undefined> {
    const running = this.#running.get(release.id);
    if (running) return running;
    const work = this.#judge(release, context, options).finally(() =>
      this.#running.delete(release.id),
    );
    this.#running.set(release.id, work);
    return work;
  }

  /** Every signal behind a release's cached verdict. */
  explain(releaseId: ReleaseId): LanguageExplanation | undefined {
    const verdict = this.#store.getVerdict(releaseId);
    if (!verdict) return undefined;
    return { verdict, signals: verdict.signals, disagreeing: disagreeingStages(verdict) };
  }

  async #judge(
    release: LanguageStageRelease,
    context: JudgeContext,
    options: CallOptions | undefined,
  ): Promise<LanguageVerdict | undefined> {
    const cached = this.#store.getVerdict(release.id);
    const signals: LanguageSignal[] = [...(cached?.signals ?? [])];
    const findings: LanguageFindings = {};
    const threshold = this.#threshold() ?? defaultConfidenceThreshold;
    let failed = false;

    for (const stage of this.#stages) {
      if (signals.some((signal) => signal.stage === stage.id)) continue;
      if (stage.id === postDownloadStage) {
        if (!context.downloadedFiles?.length) continue;
      } else if (cached || this.#settled(signals, threshold)) {
        continue;
      }
      options?.signal?.throwIfAborted();
      let result;
      try {
        result = await stage.evaluate(
          release,
          { ...context, signals: [...signals], findings: { ...findings } },
          options,
        );
      } catch (error) {
        if (!(error instanceof PluginError)) throw error;
        failed = true;
        continue;
      }
      if (result?.findings) Object.assign(findings, result.findings);
      if (result?.signal) signals.push(this.#check(stage, result.signal));
    }

    if (cached && signals.length === cached.signals.length) return cached;
    const verdict = mergeSignals(signals, this.#now().toISOString());
    if (!verdict) return undefined;
    const aiAnswered = signals.some((signal) => signal.stage === 'ai_judge');
    if (!failed || aiAnswered) this.#store.saveVerdict(release.id, verdict);
    return verdict;
  }

  #settled(signals: readonly LanguageSignal[], threshold: number): boolean {
    const merged = mergeSignals(signals, this.#now().toISOString());
    return (
      merged !== undefined &&
      merged.confidence >= threshold &&
      disagreeingStages(merged).length === 0
    );
  }

  #check(stage: LanguageStagePlugin, signal: LanguageSignal): LanguageSignal {
    if (signal.stage !== stage.id) {
      throw new Error(`The ${stage.id} stage returned a signal for ${signal.stage}`);
    }
    return LanguageSignalSchema.parse(signal);
  }
}
