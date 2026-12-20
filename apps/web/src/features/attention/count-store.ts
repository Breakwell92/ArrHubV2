import { defineStore } from 'pinia';
import { api } from '@/api';
import { useServerEvent } from '@/api/live-events';
import { useResource } from '@/stores/_base/resource';

/** How many items need a choice, for the navigation badge. */
export const useAttentionCountStore = defineStore('attention-count', () => {
  const count = useResource(async (signal) => {
    const { total } = await api.attention.list({ query: { resolved: false, pageSize: 1 }, signal });
    return total;
  });
  // These events carry the new count, so there's nothing to fetch.
  useServerEvent('attention_added', (event) => {
    count.set(event.openCount);
  });
  useServerEvent('attention_resolved', (event) => {
    count.set(event.openCount);
  });
  return count;
});
