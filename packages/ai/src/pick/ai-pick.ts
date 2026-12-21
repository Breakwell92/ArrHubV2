// The AI pick: the rules decide what is allowed, and the model decides which allowed release is
// best and says why in one line. Its prompt holds release and indexer data, the language verdict's
// codes, rule scores and the user's taste: never TMDB data, whose terms forbid AI use.
import type {
  AiClient,
  AttentionKind,
  CallOptions,
  LanguageVerdict,
  MediaType,
  PickedBy,
  ReleaseId,
} from '@arrhub/contracts';
import {
  CompareAnswerSchema,
  compareSystemPrompt,
  pickAnswerSchema,
  pickSystemPrompt,
  promptVersion,
} from './prompt.js';
import { comparePrompt, maxShortlist, pickPrompt, toShortlistLine } from './shortlist.js';
import type { AiOfferCandidate, AiPickCandidate } from './shortlist.js';

/** `PickInput` from `@arrhub/search` fits. */
export interface AiPickInput {
  mediaType: MediaType;
  /** The shortlist, best rule score first. */
  candidates: readonly AiPickCandidate[];
}

/** `CompareInput` from `@arrhub/search` fits. */
export interface AiCompareInput {
  mediaType: MediaType;
  offers: readonly AiOfferCandidate[];
}

/** A subset of `PickDecision` from `@arrhub/search`. */
export type AiPickDecision =
  | {
      action: 'grab';
      releaseId: ReleaseId;
      pickedBy: Exclude<PickedBy, 'user'>;
      reason: string;
      confidence?: number;
      verdict?: LanguageVerdict;
    }
  | {
      action: 'ask';
      kind: Extract<AttentionKind, 'approval_required' | 'ai_unreachable'>;
      reason: string;
    };

export interface AiPickLog {
  info(details: object, message: string): void;
}

export interface AiPickOptions {
  /** The AI client of the moment. Having no AI is an ordinary answer from it. */
  ai: AiClient;
  /**
   * "Auto-pick closest match", read at each pick. On by default. With no AI in reach, it grabs the
   * top rule score; off, the shortlist goes to Needs attention.
   */
  autoPickClosest?: () => boolean;
  /** The user's taste from their manual choices, read at each pick. See `tasteFromStore`. */
  taste?: () => string | undefined;
  log?: AiPickLog;
  now?: () => Date;
}

const maxReasonLength = 200;

/** The model's text as one tidy line, without a closing full stop, as a reason gets one after it. */
const oneLine = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')
    .slice(0, maxReasonLength);

/**
 * The pick step of phase 2. It plugs into the search orchestrator in place of the rule pick, inside
 * the language gate, so the language policy still applies to whatever the model chooses.
 */
export class AiPick {
  readonly #ai: AiClient;
  readonly #autoPickClosest: () => boolean;
  readonly #taste: () => string | undefined;
  readonly #log: AiPickLog | undefined;
  readonly #now: () => Date;

  constructor(options: AiPickOptions) {
    this.#ai = options.ai;
    this.#autoPickClosest = options.autoPickClosest ?? (() => true);
    this.#taste = options.taste ?? (() => undefined);
    this.#log = options.log;
    this.#now = options.now ?? (() => new Date());
  }

  async pick(input: AiPickInput, options: CallOptions = {}): Promise<AiPickDecision> {
    const candidates = input.candidates.slice(0, maxShortlist);
    const [top] = candidates;
    if (!top)
      return { action: 'ask', kind: 'approval_required', reason: 'There is nothing to pick from' };
    const taste = this.#tasteNote();
    const answer = await this.#ai.complete(
      {
        system: pickSystemPrompt,
        prompt: pickPrompt({ mediaType: input.mediaType, candidates, taste, now: this.#now() }),
        schema: pickAnswerSchema(candidates.length),
      },
      options,
    );
    if (!answer.reachable) return this.#withoutAi(top, answer.reason);
    const { choice } = answer.value;
    const chosen = candidates[choice - 1] ?? top;
    const reason = oneLine(answer.value.reason) || this.#facts(chosen);
    this.#log?.info(
      { promptVersion, model: answer.model, releaseId: chosen.release.id, choice },
      'the AI picked a release',
    );
    return { action: 'grab', releaseId: chosen.release.id, pickedBy: 'ai', reason };
  }

  /**
   * One line comparing the two nearest offers when nothing meets the requirements. Undefined when
   * there aren't two, or no AI answers: the offers go to Needs attention either way.
   */
  async compare(input: AiCompareInput, options: CallOptions = {}): Promise<string | undefined> {
    const offers = input.offers.slice(0, 2);
    if (offers.length < 2) return undefined;
    const answer = await this.#ai.complete(
      {
        system: compareSystemPrompt,
        prompt: comparePrompt({ mediaType: input.mediaType, offers, now: this.#now() }),
        schema: CompareAnswerSchema,
      },
      options,
    );
    if (!answer.reachable) return undefined;
    const comparison = oneLine(answer.value.comparison);
    return comparison || undefined;
  }

  /** With no AI: the top rule score if "Auto-pick closest match" is on, else Needs attention. */
  #withoutAi(top: AiPickCandidate, why: string): AiPickDecision {
    const score = String(Math.round(top.entry.score));
    if (this.#autoPickClosest()) {
      return {
        action: 'grab',
        releaseId: top.release.id,
        pickedBy: 'rules',
        reason: `The top rule score, ${score} of 100, as no AI answered: ${oneLine(why)}`,
      };
    }
    return {
      action: 'ask',
      kind: 'ai_unreachable',
      reason: `No AI answered (${oneLine(why)}) and Auto-pick closest match is off, so the shortlist waits for a choice`,
    };
  }

  /** A taste that fails to load is left out, as the pick works without it. */
  #tasteNote(): string | undefined {
    try {
      return this.#taste();
    } catch {
      return undefined;
    }
  }

  /** A reason from the facts, for a model that gave none. */
  #facts(candidate: AiPickCandidate): string {
    const line = toShortlistLine(candidate, 0, this.#now());
    const parts = [
      line.quality,
      `${String(line.sizeGb)} GB`,
      line.seeders !== undefined && `${String(line.seeders)} seeders`,
    ].filter((part): part is string => typeof part === 'string');
    return `Picked by the AI: ${parts.join(', ')}`;
  }
}
