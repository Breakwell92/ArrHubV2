import type { Reputation } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/**
 * How often release groups and indexers had the language they claimed, with the indexers' names.
 * Read only: the language engine keeps it.
 */
export const useReputationStore = defineStore('language-reputation', () =>
  useResource<{ entries: Reputation[]; indexerNames: Map<string, string> }>(
    async (signal) => {
      const [reputation, indexers] = await Promise.all([
        api.language.reputation({ query: { pageSize: 200 }, signal }),
        api.indexers.list({ query: { pageSize: 200 }, signal }),
      ]);
      return {
        entries: reputation.items,
        indexerNames: new Map(indexers.items.map(({ id, name }) => [id as string, name])),
      };
    },
    { isEmpty: ({ entries }) => entries.length === 0 },
  ),
);
