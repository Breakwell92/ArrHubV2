// The shortlist: the best releases that pass every filter, by rule score, and why the rest failed.
// It is built only from release data, as the AI pick sees it.
import type { ReleaseId, ShortlistEntry, ShortlistRejected } from '@arrhub/contracts';
import { checkRelease } from '../filters/filters.js';
import type {
  FilterOptions,
  Rejection,
  ReleaseCheck,
  ShortlistRelease,
  ShortlistTitle,
} from '../filters/filters.js';
import { explainScore, scoreRelease } from '../score/score.js';
import type { RuleScore, ScoreOptions } from '../score/score.js';

export const shortlistLength = 10;

export interface ShortlistOptions extends FilterOptions, ScoreOptions {}

export interface ShortlistResult {
  /** Best first, at most ten. */
  entries: ShortlistEntry[];
  /** Every release a filter refused, with the first filter it failed. */
  rejected: ShortlistRejected[];
  /** Each entry's score by part. */
  scores: Map<ReleaseId, RuleScore>;
  /** Each entry's language rank, which orders them before the score. */
  languageRanks: Map<ReleaseId, number>;
}

export interface Scored {
  release: ShortlistRelease;
  check: ReleaseCheck;
  score: RuleScore;
}

/** Best score first, then more seeders, then smaller, then by id so the order never changes. */
export const byScore = (left: Scored, right: Scored): number =>
  right.score.total - left.score.total ||
  (right.release.seeders ?? -1) - (left.release.seeders ?? -1) ||
  left.release.sizeBytes - right.release.sizeBytes ||
  left.release.id.localeCompare(right.release.id);

export const toEntry = (
  { release, check, score }: Scored,
  options: ScoreOptions,
  reasons: string[] = [],
): ShortlistEntry => ({
  releaseId: release.id,
  score: score.total,
  reasons: [
    ...reasons,
    ...(check.languageNote ? [check.languageNote] : []),
    ...explainScore(release, score, options),
  ],
  ...(check.verdict && { verdict: check.verdict }),
  meetsRequirements: check.failures.length === 0,
  ...(release.parsed.quality !== undefined && { qualityName: release.parsed.quality }),
  sizeBytes: release.sizeBytes,
  ...(release.seeders !== undefined && { seeders: release.seeders }),
});

// The contract has no code for a season pack with no episode count, so it is grouped with sizes
// over the limit: its size can't be shown to fit. The reason says which.
const toRejected = (releaseId: ReleaseId, { code, reason }: Rejection): ShortlistRejected => ({
  releaseId,
  code: code === 'unknown_episodes' ? 'too_big' : code,
  reason,
});

/** The language rank first, so a fallback language sits below every full match. */
export const byLanguageThenScore = (left: Scored, right: Scored): number =>
  left.check.languageRank - right.check.languageRank || byScore(left, right);

/** Releases once each, by id, keeping the first. */
export const uniqueReleases = <T extends ShortlistRelease>(releases: readonly T[]): T[] => {
  const seen = new Set<ReleaseId>();
  return releases.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
};

/**
 * The top ten releases that pass every hard filter, by language rank then rule score, and every release that failed,
 * with the reason. Releases that pass but miss the top ten are left out.
 */
export const buildShortlist = (
  releases: readonly ShortlistRelease[],
  title: ShortlistTitle,
  options: ShortlistOptions = {},
): ShortlistResult => {
  const rejected: ShortlistRejected[] = [];
  const passed: Scored[] = [];
  for (const release of uniqueReleases(releases)) {
    const check = checkRelease(release, title, options);
    const [failure] = check.failures;
    if (failure) rejected.push(toRejected(release.id, failure));
    else passed.push({ release, check, score: scoreRelease(release, title, options) });
  }
  const top = passed.sort(byLanguageThenScore).slice(0, shortlistLength);
  return {
    entries: top.map((scored) => toEntry(scored, options)),
    rejected,
    scores: new Map(top.map(({ release, score }) => [release.id, score])),
    languageRanks: new Map(top.map(({ release, check }) => [release.id, check.languageRank])),
  };
};
