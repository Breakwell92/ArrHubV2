import type { LanguageStage } from '../domain/index.js';
import type {
  CallOptions,
  LanguageStageContext,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageStageResult,
} from '../plugins/index.js';
import { Fake } from './fake.js';

/** Says nothing unless given a `result`. */
export class FakeLanguageStage extends Fake<'evaluate'> implements LanguageStagePlugin {
  readonly id: LanguageStage;
  readonly costTier: number;
  result: LanguageStageResult | undefined;

  constructor(seed: { id?: LanguageStage; costTier?: number; result?: LanguageStageResult } = {}) {
    super();
    this.id = seed.id ?? 'release_name';
    this.costTier = seed.costTier ?? 0;
    this.result = seed.result;
  }

  evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
    options?: CallOptions,
  ): Promise<LanguageStageResult | undefined> {
    return this.respond('evaluate', [release, context], options, () => this.result);
  }
}
