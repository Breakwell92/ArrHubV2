import type {
  DownloadItemId,
  ImportResult,
  LanguageVerdict,
  QueueItem,
  ReleaseId,
} from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import { api } from '@/api';
import { type ServerEventOf, useServerEvent } from '@/api/live-events';
import { useResource } from '@/stores/_base/resource';
import { type ImportRetry, retryOutcome, retryRefusal } from './import-retry';

export interface QueuePage {
  items: QueueItem[];
  total: number;
}

/** More than anyone keeps downloading at once. The server caps a page at 200. */
const pageSize = 200;

const newestFirst = (left: QueueItem, right: QueueItem) =>
  right.createdAt.localeCompare(left.createdAt);

/**
 * The queue after a `queue_progress` event, which carries only the downloads that changed or left.
 * One it hasn't seen before is new, and goes in by its age.
 */
export const applyProgress = (
  page: QueuePage,
  { items, removed }: Pick<ServerEventOf<'queue_progress'>, 'items' | 'removed'>,
): QueuePage => {
  const changed = new Map(items.map((item) => [item.id, item]));
  const gone = new Set<string>(removed);
  const kept = page.items
    .filter((item) => !gone.has(item.id))
    .map((item) => {
      const update = changed.get(item.id);
      changed.delete(item.id);
      // An update without the import's result doesn't mean it went away.
      return update ? { ...update, importResult: update.importResult ?? item.importResult } : item;
    });
  const added = [...changed.values()].filter((item) => !gone.has(item.id));
  const next = added.length > 0 ? [...added, ...kept].sort(newestFirst) : kept;
  return { items: next, total: Math.max(0, page.total + next.length - page.items.length) };
};

/** The queue after an import ended, for a server that says so apart from the progress. */
export const applyImport = (page: QueuePage, result: ImportResult): QueuePage => {
  if (!page.items.some((item) => item.id === result.downloadItemId)) return page;
  return {
    ...page,
    items: page.items.map((item) =>
      item.id === result.downloadItemId ? { ...item, importResult: result } : item,
    ),
  };
};

export interface LanguageCheck {
  passed: boolean;
  verdict: LanguageVerdict;
}

/** Downloads, kept current by the events the server pushes instead of polling. */
export const useQueueStore = defineStore('queue', () => {
  const resource = useResource(
    async (signal): Promise<QueuePage> => {
      const { items, total } = await api.queue.list({ query: { pageSize }, signal });
      return { items, total };
    },
    { isEmpty: ({ items }) => items.length === 0 },
  );

  /** The latest language check of each release, from `language_check` events. */
  const checks = shallowRef<ReadonlyMap<ReleaseId, LanguageCheck>>(new Map());

  /** The latest "Retry import" of each download, while it runs and once it ended. */
  const retries = shallowRef<ReadonlyMap<DownloadItemId, ImportRetry>>(new Map());

  useServerEvent('queue_progress', (event) => {
    // Before the first answer there's nothing to change, and the answer is newer anyway.
    if (resource.data.value) resource.set(applyProgress(resource.data.value, event));
  });
  useServerEvent('import_done', ({ result }) => {
    if (resource.data.value) resource.set(applyImport(resource.data.value, result));
    // A later import, such as the hourly retry, makes what a finished retry said out of date.
    const retry = retries.value.get(result.downloadItemId);
    if (retry && retry.state !== 'running') {
      const next = new Map(retries.value);
      next.delete(result.downloadItemId);
      retries.value = next;
    }
  });
  useServerEvent('language_check', ({ releaseId, passed, verdict }) => {
    if (releaseId === undefined) return;
    checks.value = new Map(checks.value).set(releaseId, { passed, verdict });
  });

  /** Asks the server to remove a download. It goes from the list at once. */
  const remove = async (
    downloadItemId: DownloadItemId,
    options: { blocklist: boolean; searchAgain: boolean },
  ) => {
    await api.queue.remove({ params: { downloadItemId }, query: options });
    if (resource.data.value) {
      resource.set(applyProgress(resource.data.value, { items: [], removed: [downloadItemId] }));
    }
  };

  const setRetry = (downloadItemId: DownloadItemId, retry: ImportRetry) => {
    retries.value = new Map(retries.value).set(downloadItemId, retry);
  };

  /** Asks the server to import a download whose import failed, now. Its row shows how it went. */
  const retryImport = async (downloadItemId: DownloadItemId) => {
    if (retries.value.get(downloadItemId)?.state === 'running') return;
    setRetry(downloadItemId, { state: 'running' });
    try {
      const item = await api.queue.retryImport({ params: { downloadItemId } });
      if (resource.data.value) {
        resource.set(applyProgress(resource.data.value, { items: [item], removed: [] }));
      }
      setRetry(downloadItemId, retryOutcome(item));
    } catch (error) {
      setRetry(downloadItemId, retryRefusal(error));
    }
  };

  return { ...resource, checks, remove, retries, retryImport };
});
