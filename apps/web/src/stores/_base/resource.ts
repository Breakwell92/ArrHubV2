import { computed, onScopeDispose, shallowRef } from 'vue';
import { type ServerEventType, useServerEvent } from '@/api/live-events';

export interface ResourceOptions<T> {
  /** Events after which the data is out of date. `resync` always counts. */
  refetchOn?: ServerEventType[];
  isEmpty?: (data: T) => boolean;
  /**
   * The data answers what someone typed or chose, which changes. An empty answer to the last
   * question then says nothing about this one: it isn't shown while loading, nor after a failure.
   */
  answersQuery?: boolean;
}

/**
 * Something a store loads from the server. Use it in a Pinia setup store and return all of it. A
 * component that shows the data calls `keepFresh()`, then renders by `state`.
 */
export const useResource = <T>(
  load: (signal: AbortSignal) => Promise<T>,
  { refetchOn = [], isEmpty = () => false, answersQuery = false }: ResourceOptions<T> = {},
) => {
  const data = shallowRef<T>();
  const error = shallowRef<unknown>();
  const loading = shallowRef(false);
  let request: AbortController | undefined;
  let again = false;
  let viewers = 0;

  /** Old data stays on screen while it reloads, and after a reload fails, but see `answersQuery`. */
  const state = computed(() => {
    if (data.value !== undefined) {
      if (!isEmpty(data.value)) return 'ready';
      return answersQuery && loading.value ? 'loading' : 'empty';
    }
    return error.value === undefined || loading.value ? 'loading' : 'error';
  });

  const cancel = () => {
    request?.abort();
    request = undefined;
    again = false;
    loading.value = false;
  };

  /** Loads again, dropping the answer to any earlier request. */
  const refresh = async (): Promise<void> => {
    cancel();
    const current = new AbortController();
    request = current;
    loading.value = true;
    try {
      const answer = await load(current.signal);
      if (request !== current) return;
      data.value = answer;
      error.value = undefined;
    } catch (reason) {
      if (request !== current) return;
      if (answersQuery) data.value = undefined;
      error.value = reason;
    }
    const repeat = again;
    cancel();
    if (repeat) await refresh();
  };

  /** Replaces the data with something newer than any answer still on its way. */
  const set = (value: T) => {
    cancel();
    data.value = value;
    error.value = undefined;
  };

  /** Loads again if anything shows the data. For a change that `refetchOn` can't name. */
  const stale = () => {
    if (viewers === 0) return;
    // Restarting on every event could mean never finishing, so let this request end first.
    if (loading.value) again = true;
    else void refresh();
  };
  for (const type of new Set<ServerEventType>(['resync', ...refetchOn])) {
    useServerEvent(type, stale);
  }

  /** Call in the setup of whatever shows the data. Loads it, and keeps it current while shown. */
  const keepFresh = () => {
    viewers += 1;
    if (viewers === 1) void refresh();
    onScopeDispose(() => {
      viewers -= 1;
      if (viewers === 0) cancel();
    });
  };

  return { data, error, loading, state, refresh, stale, set, keepFresh };
};
