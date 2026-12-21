import type {
  CleanupList,
  CleanupSuggestion,
  HealthSummary,
  IndexerHealthEntry,
} from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** Each folder's disk, with the warning threshold. The screen counts indexers from their list. */
export const useHealthSummaryStore = defineStore('health-summary', () =>
  useResource<HealthSummary>((signal) => api.health.summary({ signal }), {
    // The event carries the bare disks, without their roles and warnings.
    refetchOn: ['disk_space'],
  }),
);

/** Each indexer's success rate, response time, last error and backoff. */
export const useIndexerHealthStore = defineStore('indexer-health', () => {
  const resource = useResource<{ items: IndexerHealthEntry[] }>(
    (signal) => api.health.indexers({ signal }),
    { refetchOn: ['indexer_health'] },
  );

  /**
   * Tests an indexer as it is saved. An answer ends its backoff, and the server records the result
   * in its health, so the list loads again after.
   */
  const tryAgain = async (indexerId: IndexerHealthEntry['indexerId']) => {
    try {
      return await api.indexers.test({ params: { indexerId }, body: {} });
    } finally {
      void resource.refresh();
    }
  };

  return { ...resource, tryAgain };
});

export type SeededTorrent = Extract<CleanupSuggestion, { kind: 'seeded_torrent' }>;
export type SupersededFile = Extract<CleanupSuggestion, { kind: 'superseded_file' }>;

/** What could go to free space. Nothing goes until the user accepts it. */
export const useCleanupStore = defineStore('health-cleanup', () => {
  const resource = useResource<CleanupList>((signal) => api.health.cleanup({ signal }));

  /** Drops a suggestion that has been acted on, without waiting for the list to load again. */
  const drop = (id: string) => {
    const list = resource.data.value;
    if (!list) return;
    const gone = list.items.find((item) => item.id === id);
    resource.set({
      ...list,
      items: list.items.filter((item) => item !== gone),
      reclaimableBytes: list.reclaimableBytes - (gone?.reclaimableBytes ?? 0),
    });
  };

  /** Removes a seeded torrent and its downloaded data through the queue. Library files stay. */
  const removeTorrent = async ({ id, downloadItemId }: SeededTorrent) => {
    await api.queue.remove({ params: { downloadItemId }, query: {} });
    drop(id);
  };

  /** Deletes a replaced library file for good, as there is no recycle folder yet. */
  const removeFile = async ({ id, path }: SupersededFile) => {
    const removed = await api.health.removeFile({ body: { path, deletePermanently: true } });
    drop(id);
    return removed;
  };

  return { ...resource, removeTorrent, removeFile };
});
