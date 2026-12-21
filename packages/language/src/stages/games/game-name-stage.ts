import type {
  LanguageCode,
  LanguageSignal,
  LanguageStagePlugin,
  LanguageStageRelease,
  LanguageStageResult,
} from '@arrhub/contracts';
import type { ReputationPrior } from '../name/name-stage.js';
import { readGameName, type GameNameBasis } from './read-game-name.js';

export interface GameNameStageOptions {
  reputation?: ReputationPrior;
  now?: () => Date;
}

const highest = 0.95;

/**
 * Stage 1 for games: reads the region words (EUR, USA, JPN), language words and lists (MULTi5,
 * GERMAN, `(En,Fr,De)`) the parser picked out of a game release's name, and the group's habits.
 * A game's languages, spoken or written, are given as audio. Rule based and free; never calls a
 * model. `ReleaseNameStage` hands game releases to it, so the pipeline needs no other stage.
 */
export class GameReleaseNameStage implements LanguageStagePlugin {
  readonly id = 'release_name' as const;
  readonly costTier = 0;
  readonly #reputation: ReputationPrior | undefined;
  readonly #now: () => Date;

  constructor(options: GameNameStageOptions = {}) {
    this.#reputation = options.reputation;
    this.#now = options.now ?? (() => new Date());
  }

  evaluate(release: LanguageStageRelease): Promise<LanguageStageResult | undefined> {
    return Promise.resolve(this.#evaluate(release));
  }

  #evaluate(release: LanguageStageRelease): LanguageStageResult | undefined {
    const reading = readGameName(release);
    const tokens = release.parsed.languageTokens;
    const subtitles = release.parsed.subtitleLanguages;
    if (!reading && subtitles.length === 0) return undefined;
    const signal: LanguageSignal = {
      stage: this.id,
      audioLanguages: (reading?.audio ?? []) as LanguageCode[],
      subtitleLanguages: [...subtitles],
      confidence: round(reading ? this.#weigh(reading.confidence, reading.basis, release) : 0.4),
      reasons: [reading?.reason ?? 'the name names subtitles only'],
      ...(tokens.length > 0 && { evidence: tokens.join(', ') }),
      checkedAt: this.#now().toISOString(),
    };
    return { signal };
  }

  /** Moves the confidence toward what the group's and indexer's record says, when there is one. */
  #weigh(confidence: number, basis: GameNameBasis, release: LanguageStageRelease): number {
    const reputation = this.#reputation;
    if (!reputation) return confidence;
    const group = release.parsed.releaseGroup;
    const trusts = [
      group === undefined ? undefined : reputation.trust('release_group', group, basis),
      reputation.trust('indexer', release.indexerId, basis),
    ].filter((trust) => trust !== undefined);
    if (trusts.length === 0) return confidence;
    const trust = trusts.reduce((sum, value) => sum + value, 0) / trusts.length;
    // As stage 1 does: neutral at 0.5, full trust raises it by 40%, none lowers it by 40%.
    return Math.min(highest, Math.max(0.05, confidence * (0.6 + 0.8 * trust)));
  }
}

const round = (value: number) => Math.round(value * 100) / 100;
