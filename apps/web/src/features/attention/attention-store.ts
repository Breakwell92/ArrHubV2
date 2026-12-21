import type { AttentionAction, AttentionEntry, AttentionItemId } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useServerEvent } from '@/api/live-events';
import { useResource } from '@/stores/_base/resource';

/** More than anyone leaves waiting. The server caps a page at 200. */
const pageSize = 200;

const newestFirst = (left: AttentionEntry, right: AttentionEntry) =>
  right.createdAt.localeCompare(left.createdAt);

/**
 * The open items after an `attention_added` event. An item asked again comes with the same id, so
 * it replaces the old one where it is; a new one goes in by its age.
 */
export const applyAdded = (items: readonly AttentionEntry[], item: AttentionEntry) => {
  if (item.resolved) return applyResolved(items, item.id);
  if (items.some((one) => one.id === item.id)) {
    return items.map((one) => (one.id === item.id ? item : one));
  }
  return [item, ...items].sort(newestFirst);
};

export const applyResolved = (items: readonly AttentionEntry[], id: AttentionItemId) =>
  items.filter((one) => one.id !== id);

/** What needs a choice, kept current by `attention_added` and `attention_resolved`. */
export const useAttentionStore = defineStore('attention', () => {
  const resource = useResource(
    async (signal): Promise<AttentionEntry[]> => {
      const { items } = await api.attention.list({
        query: { resolved: false, pageSize },
        signal,
      });
      return items;
    },
    { isEmpty: (items) => items.length === 0 },
  );

  useServerEvent('attention_added', ({ item }) => {
    // Before the first answer there's nothing to change, and the answer is newer anyway.
    if (resource.data.value) resource.set(applyAdded(resource.data.value, item));
  });
  useServerEvent('attention_resolved', ({ attentionItemId }) => {
    if (resource.data.value) resource.set(applyResolved(resource.data.value, attentionItemId));
  });

  /**
   * Takes an action. The item leaves the list once the server has resolved it, and stays when the
   * server refuses, so the error can be read and something else tried.
   */
  const act = async (id: AttentionItemId, action: AttentionAction) => {
    const entry = await api.attention.act({ params: { attentionItemId: id }, body: action });
    if (resource.data.value) resource.set(applyResolved(resource.data.value, id));
    return entry;
  };

  /** Drops an item the server says is already resolved, without waiting for a refresh. */
  const forget = (id: AttentionItemId) => {
    if (resource.data.value) resource.set(applyResolved(resource.data.value, id));
  };

  return { ...resource, act, forget };
});
