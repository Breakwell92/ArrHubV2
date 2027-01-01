import type { FileMagnet, MediaFileId, TitleId } from '@arrhub/contracts';
import { computed, type MaybeRefOrGetter, toValue, watch } from 'vue';
import { api } from '@/api';
import { copyText } from '@/features/player/vlc';
import { useResource } from '@/stores/_base/resource';
import { isAdmin } from '@/stores/session';

/** Magnet links for the torrents a title's files came from. Only admins get them. */
export const useTitleMagnets = (titleId: MaybeRefOrGetter<TitleId>) => {
  const { data, keepFresh, refresh } = useResource(
    async (signal) =>
      isAdmin.value
        ? (await api.files.listMagnets({ params: { titleId: toValue(titleId) }, signal })).magnets
        : [],
    { refetchOn: ['import_done'] },
  );
  keepFresh();
  watch([() => toValue(titleId), isAdmin], () => void refresh());

  const magnets = computed(() => data.value ?? []);
  /** The link for one file, or none. */
  const magnetsOf = (fileId: MediaFileId): FileMagnet[] =>
    magnets.value.filter(({ fileIds }) => fileIds.includes(fileId));
  return { magnets, magnetsOf };
};

/**
 * Puts a link on the clipboard. False when the browser won't; rejects when the link doesn't come.
 * Safari only lets a page copy right after a tap, so a link still on its way is handed over as a
 * promise, which it waits for.
 */
export const copyLink = async (link: string | Promise<string>): Promise<boolean> => {
  if (typeof link === 'string') return copyText(link);
  const { clipboard } = navigator as Partial<Navigator>;
  if (clipboard && 'write' in clipboard && typeof ClipboardItem !== 'undefined') {
    const blob = link.then((text) => new Blob([text], { type: 'text/plain' }));
    try {
      await clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return true;
    } catch {
      // Either the link didn't come, which the next line throws, or this way isn't supported.
    }
  }
  return copyText(await link);
};
