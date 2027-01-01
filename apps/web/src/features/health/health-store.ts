import type {
  CleanupList,
  CleanupSuggestion,
  HealthSummary,
  IndexerHealthEntry,
  LibraryFile,
} from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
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

/** How many files the cleanup section lists, and how many more the full page loads at a time. */
export const oldestCount = 10;
export const filesPerPage = 50;
// The most one request may delete.
const deletesAtOnce = 200;

export interface DeletedFiles {
  ids: LibraryFile['id'][];
  failed: { id: LibraryFile['id']; message: string }[];
  freedBytes: number;
}

/** Deletes library files for good. ArrHub then stops looking for what they held. */
const deleteFiles = async (files: readonly LibraryFile[]): Promise<DeletedFiles> => {
  const result: DeletedFiles = { ids: [], failed: [], freedBytes: 0 };
  for (let start = 0; start < files.length; start += deletesAtOnce) {
    const fileIds = files.slice(start, start + deletesAtOnce).map(({ id }) => id);
    const answer = await api.health.deleteLibraryFiles({
      body: { fileIds, deletePermanently: true },
    });
    result.ids.push(...answer.deleted);
    result.failed.push(...answer.failed);
    result.freedBytes += answer.freedBytes;
  }
  return result;
};

interface FileList {
  items: LibraryFile[];
  total: number;
}

/** The oldest few files in the library, for the cleanup section. */
export const useOldestFilesStore = defineStore('health-oldest-files', () => {
  const resource = useResource<FileList>((signal) =>
    api.health.libraryFiles({ query: { pageSize: oldestCount }, signal }),
  );

  /** Loads again after, so the next oldest take the places of the deleted ones. */
  const remove = async (files: readonly LibraryFile[]) => {
    try {
      return await deleteFiles(files);
    } finally {
      void resource.refresh();
    }
  };

  return { ...resource, remove };
});

/** Every file in the library, the oldest first, a page at a time. */
export const useLibraryFilesStore = defineStore('health-library-files', () => {
  const resource = useResource<FileList>((signal) =>
    api.health.libraryFiles({ query: { pageSize: filesPerPage }, signal }),
  );
  const loadingMore = shallowRef(false);
  const moreError = shallowRef<unknown>();
  const hasMore = computed(() => {
    const list = resource.data.value;
    return list !== undefined && list.items.length < list.total;
  });

  const loadMore = async () => {
    const before = resource.data.value;
    if (!before || loadingMore.value) return;
    loadingMore.value = true;
    moreError.value = undefined;
    try {
      // After a delete the list isn't whole pages, so this can hold some that are shown already.
      const page = Math.floor(before.items.length / filesPerPage) + 1;
      const next = await api.health.libraryFiles({ query: { page, pageSize: filesPerPage } });
      // Changed meanwhile, so the page may not follow what is shown.
      if (resource.data.value !== before) return;
      const shown = new Set(before.items.map(({ id }) => id));
      const added = next.items.filter(({ id }) => !shown.has(id));
      if (added.length === 0) void resource.refresh();
      else resource.set({ items: [...before.items, ...added], total: next.total });
    } catch (error) {
      moreError.value = error;
    } finally {
      loadingMore.value = false;
    }
  };

  const remove = async (files: readonly LibraryFile[]) => {
    try {
      const result = await deleteFiles(files);
      const gone = new Set(result.ids);
      const list = resource.data.value;
      if (list) {
        const items = list.items.filter(({ id }) => !gone.has(id));
        resource.set({ items, total: list.total - gone.size });
        if (items.length === 0) void resource.refresh();
      }
      return result;
    } catch (error) {
      // Some may have gone before the request failed.
      void resource.refresh();
      throw error;
    }
  };

  return { ...resource, hasMore, loadingMore, moreError, loadMore, remove };
});
