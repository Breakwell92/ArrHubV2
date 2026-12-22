import type { TitleRequest } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** Titles members asked for: everyone's for an admin, and your own otherwise. */
export const useRequestsStore = defineStore('requests', () => {
  const resource = useResource<TitleRequest[]>(
    async (signal) => (await api.requests.list({ signal })).items,
    { refetchOn: ['request_changed'], isEmpty: (items) => items.length === 0 },
  );
  const waiting = computed(
    () => resource.data.value?.filter(({ status }) => status === 'waiting') ?? [],
  );
  /** What went wrong with an answer, by request id. */
  const failures = shallowRef<Record<string, string>>({});
  const busy = shallowRef<ReadonlySet<string>>(new Set());
  const attempt = async (key: string, action: () => Promise<unknown>) => {
    if (busy.value.has(key)) return;
    busy.value = new Set([...busy.value, key]);
    failures.value = Object.fromEntries(
      Object.entries(failures.value).filter(([one]) => one !== key),
    );
    try {
      await action();
    } catch (reason) {
      failures.value = {
        ...failures.value,
        [key]: reason instanceof ApiError ? reason.message : "The server can't be reached",
      };
    }
    await resource.refresh();
    busy.value = new Set([...busy.value].filter((one) => one !== key));
  };

  const approve = ({ id: requestId }: TitleRequest) =>
    attempt(requestId, () => api.requests.approve({ params: { requestId } }));
  const decline = ({ id: requestId }: TitleRequest) =>
    attempt(requestId, () => api.requests.decline({ params: { requestId } }));
  const remove = ({ id: requestId }: TitleRequest) =>
    attempt(requestId, () => api.requests.remove({ params: { requestId } }));

  return {
    ...resource,
    waiting,
    failures,
    busy,
    approve,
    decline,
    remove,
  };
});
