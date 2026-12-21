import type { Reputation } from '@arrhub/contracts';

export interface ReputationRow {
  id: string;
  kind: Reputation['kind'];
  name: string;
  claim: string;
  held: number;
  total: number;
  /** From 0 to 1. Undefined while there is nothing to go on. */
  share: number | undefined;
  tone: 'good' | 'mixed' | 'bad';
}

const toneOf = (share: number | undefined): ReputationRow['tone'] => {
  if (share === undefined) return 'mixed';
  if (share >= 0.9) return 'good';
  return share < 0.5 ? 'bad' : 'mixed';
};

/** "dual_audio" as "Dual audio". */
export const claimLabel = (claim: string): string => {
  const words = claim.replaceAll('_', ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * One row for each entry, most trusted first within its kind. Counts fade with age, so they are
 * rounded for showing. Indexers are named by their id until their names are known.
 */
export const reputationRows = (
  entries: readonly Reputation[],
  indexerNames: ReadonlyMap<string, string>,
): ReputationRow[] =>
  entries
    .map((entry) => {
      const total = entry.correct + entry.wrong;
      const share = total > 0 ? entry.correct / total : undefined;
      const tone = toneOf(share);
      return {
        id: `${entry.kind}:${entry.key}:${entry.claim}`,
        kind: entry.kind,
        name: entry.kind === 'indexer' ? (indexerNames.get(entry.key) ?? entry.key) : entry.key,
        claim: claimLabel(entry.claim),
        held: Math.round(entry.correct),
        total: Math.round(total),
        share,
        tone,
      };
    })
    .sort(
      (a, b) =>
        (b.share ?? -1) - (a.share ?? -1) || b.total - a.total || a.name.localeCompare(b.name),
    );
