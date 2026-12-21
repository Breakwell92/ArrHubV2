// The pick step: which shortlisted release to grab, or to ask the user. Phase 1 takes the top rule
// score. The AI pick replaces it in phase 2, so its input holds release data only: never a title,
// overview or anything else from a metadata provider.
import type {
  AttentionKind,
  CallOptions,
  LanguageVerdict,
  MediaType,
  PickedBy,
  Release,
  ReleaseId,
  ShortlistEntry,
} from '@arrhub/contracts';
import type { ScoreParts } from '../score/score.js';

/** A release as the pick step sees it. */
export type PickRelease = Pick<
  Release,
  | 'id'
  | 'releaseName'
  | 'parsed'
  | 'indexerId'
  | 'sizeBytes'
  | 'seeders'
  | 'leechers'
  | 'publishDate'
>;

export interface PickCandidate {
  release: PickRelease;
  /** The shortlist entry: score, reasons and whether it meets the requirements. */
  entry: ShortlistEntry;
  /** The rule score by part, when it was scored. */
  parts?: ScoreParts;
}

export interface PickInput {
  mediaType: MediaType;
  /** The shortlist, best rule score first. Never empty. */
  candidates: readonly PickCandidate[];
}

export type PickDecision =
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
      kind: Extract<AttentionKind, 'approval_required' | 'low_confidence' | 'ai_unreachable'>;
      reason: string;
      confidence?: number;
      /** The release it asks about, when there is one, and its language verdict. */
      releaseId?: ReleaseId;
      verdict?: LanguageVerdict;
    };

/** Chooses from a shortlist. The orchestrator calls it and does the rest. */
export interface PickStep {
  pick(input: PickInput, options?: CallOptions): Promise<PickDecision>;
}

/** Copies only the release fields the pick step may see, so nothing else can slip in. */
export const toPickRelease = (release: PickRelease): PickRelease => ({
  id: release.id,
  releaseName: release.releaseName,
  parsed: release.parsed,
  indexerId: release.indexerId,
  sizeBytes: release.sizeBytes,
  ...(release.seeders !== undefined && { seeders: release.seeders }),
  ...(release.leechers !== undefined && { leechers: release.leechers }),
  ...(release.publishDate !== undefined && { publishDate: release.publishDate }),
});

export interface RulePickOptions {
  /** The "Auto-pick closest match" setting, read at each pick. On by default. */
  autoPickClosest?: () => boolean;
}

/**
 * Phase 1: the top rule score when "Auto-pick closest match" is on, otherwise the shortlist goes to
 * Needs attention.
 */
export const rulePick = ({ autoPickClosest = () => true }: RulePickOptions = {}): PickStep => ({
  pick: ({ candidates }) => {
    const [top] = candidates;
    if (!top) {
      return Promise.resolve({
        action: 'ask',
        kind: 'approval_required',
        reason: 'There is nothing to pick from',
      });
    }
    if (!autoPickClosest()) {
      return Promise.resolve({
        action: 'ask',
        kind: 'approval_required',
        reason: 'Auto-pick closest match is off, so the shortlist waits for a choice',
      });
    }
    return Promise.resolve({
      action: 'grab',
      releaseId: top.release.id,
      pickedBy: 'rules',
      reason: `The top rule score, ${String(top.entry.score)} of 100`,
    });
  },
});
