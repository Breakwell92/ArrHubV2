import type { Indexer } from '@arrhub/contracts';

/** The definitions anime prefers, best first: Nyaa, then nekoBT. */
export const preferredAnimeIndexers = ['nyaasi', 'nekobt'] as const;

const rank = (indexer: Pick<Indexer, 'definitionId'>) => {
  const index = (preferredAnimeIndexers as readonly (string | undefined)[]).indexOf(
    indexer.definitionId,
  );
  return index === -1 ? preferredAnimeIndexers.length : index;
};

/**
 * Indexers in the order an anime search should use them: Nyaa and nekoBT first, then the rest by
 * priority. Nothing calls it yet, as the contracts give a module no say in indexer order.
 */
export const preferAnimeIndexers = <T extends Pick<Indexer, 'definitionId' | 'priority'>>(
  indexers: readonly T[],
): T[] => indexers.toSorted((a, b) => rank(a) - rank(b) || a.priority - b.priority);
