import type { ReleaseId, SearchTarget, ShortlistId } from '@arrhub/contracts';
import { api } from '@/api';
import { useServerEvent } from '@/api/live-events';
import { useResource } from '@/stores/_base/resource';

/**
 * Starts an interactive search for `target` when first shown, then follows it as each indexer
 * answers. `again()` starts a new one and keeps the old results on screen until it answers.
 */
export const useInteractiveSearch = (target: SearchTarget) => {
  let searchId: ShortlistId | undefined;

  const search = useResource(async (signal) => {
    if (searchId !== undefined) return api.search.get({ params: { searchId }, signal });
    const started = await api.search.start({ body: target, signal });
    searchId = started.id;
    return started;
  });

  // The event only says there is more. A late answer to an older request is dropped.
  useServerEvent('search_progress', (event) => {
    if (event.searchId === searchId) void search.refresh();
  });

  const again = () => {
    searchId = undefined;
    void search.refresh();
  };

  const grab = (releaseId: ReleaseId) => {
    if (searchId === undefined) return Promise.reject(new Error('The search has not started'));
    return api.search.grab({ body: { searchId, releaseId } });
  };

  return { ...search, again, grab };
};
