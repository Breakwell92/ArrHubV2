import type { IndexerDefinition, IndexerEntry, IndexerHealth } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** The indexers with their health, by priority, and the bundled ones that can be added. */
export const useIndexersStore = defineStore('indexer-settings', () => {
  const resource = useResource<{ indexers: IndexerEntry[]; definitions: IndexerDefinition[] }>(
    async (signal) => {
      const [indexers, definitions] = await Promise.all([
        api.indexers.list({ query: { pageSize: 200 }, signal }),
        api.indexers.definitions({ query: { pageSize: 200 }, signal }),
      ]);
      return { indexers: indexers.items, definitions: definitions.items };
    },
    { isEmpty: () => false },
  );

  const byPriority = (indexers: IndexerEntry[]) =>
    [...indexers].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name));

  /** Puts a saved indexer in place of the old one, or adds it. */
  const keep = (indexer: IndexerEntry) => {
    const data = resource.data.value;
    if (!data) return;
    const others = data.indexers.filter(({ id }) => id !== indexer.id);
    resource.set({ ...data, indexers: byPriority([...others, indexer]) });
  };

  const drop = (indexerId: IndexerEntry['id']) => {
    const data = resource.data.value;
    if (!data) return;
    resource.set({ ...data, indexers: data.indexers.filter(({ id }) => id !== indexerId) });
  };

  /** From the `indexer_health` event. */
  const setHealth = ({ indexerId, ...health }: IndexerHealth) => {
    const indexer = resource.data.value?.indexers.find(({ id }) => id === indexerId);
    if (indexer) keep({ ...indexer, health });
  };

  return { ...resource, keep, drop, setHealth };
});
