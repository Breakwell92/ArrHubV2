import type { Copy, CopyOptions, FileCopies, MediaFileId } from '@arrhub/contracts';
import { ApiError } from '@arrhub/contracts/client';
import { type MaybeRefOrGetter, shallowRef, toValue } from 'vue';
import { api } from '@/api';
import { useServerEvent } from '@/api/live-events';
import { useResource } from '@/stores/_base/resource';

/** Whether a copy is still on its way. */
export const isPending = (copy: Pick<Copy, 'status'>): boolean =>
  copy.status === 'queued' || copy.status === 'converting';

/** What went wrong, in words to show. */
const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.problem.title : 'The server could not be reached';

/**
 * A file's smaller copies for a phone: the estimated sizes, the copies being made or ready, and
 * starting and cancelling them. Progress comes with the `copy_progress` event.
 */
export const useFileCopies = (fileId: MaybeRefOrGetter<MediaFileId>) => {
  const copies = useResource((signal) =>
    api.copies.list({ params: { fileId: toValue(fileId) }, signal }),
  );
  const starting = shallowRef(false);
  const startError = shallowRef<string>();

  const update = (change: (list: Copy[]) => Copy[]) => {
    const current = copies.data.value;
    if (current) copies.set({ ...current, copies: change(current.copies) } satisfies FileCopies);
  };
  const upsert = (copy: Copy) => {
    update((list) => [copy, ...list.filter(({ id }) => id !== copy.id)]);
  };

  useServerEvent('copy_progress', ({ fileId: changed, copyId, status, progress }) => {
    if (changed !== toValue(fileId)) return;
    const known = copies.data.value?.copies.some(({ id }) => id === copyId) === true;
    // A ready copy needs its link, and an unknown one the rest of it.
    if (known && (status === 'queued' || status === 'converting')) {
      update((list) =>
        list.map((copy) => (copy.id === copyId ? { ...copy, status, progress } : copy)),
      );
    } else void copies.refresh();
  });

  const start = async (options: CopyOptions): Promise<Copy | undefined> => {
    starting.value = true;
    startError.value = undefined;
    try {
      const copy = await api.copies.start({ params: { fileId: toValue(fileId) }, body: options });
      upsert(copy);
      return copy;
    } catch (error) {
      startError.value = messageOf(error);
      return undefined;
    } finally {
      starting.value = false;
    }
  };

  /** Cancels a copy being made, or removes a ready one from the server. */
  const cancel = async (copy: Copy): Promise<void> => {
    try {
      await api.copies.cancel({ params: { fileId: copy.fileId, copyId: copy.id } });
    } catch (error) {
      // Already gone is what was wanted.
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
    update((list) => list.filter(({ id }) => id !== copy.id));
  };

  /** Asks again for a ready copy, whose link has run out. */
  const renew = async (copy: Copy): Promise<Copy | undefined> => {
    try {
      const fresh = await api.copies.get({ params: { fileId: copy.fileId, copyId: copy.id } });
      upsert(fresh);
      return fresh;
    } catch {
      return undefined;
    }
  };

  return { ...copies, starting, startError, start, cancel, renew };
};
