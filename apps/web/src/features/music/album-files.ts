import type { FileLinks, LibraryTitleDetail, MediaFileId } from '@arrhub/contracts';
import { computed, type Ref, shallowRef, watch } from 'vue';
import { api } from '@/api';
import { isExpired, saveFile } from '@/features/downloads/links';

/**
 * Links that play or save an album's tracks. They are asked for when the album opens, because a
 * phone only lets a tap start sound at once, not after waiting for an answer.
 */
export const useAlbumFiles = (detail: Readonly<Ref<LibraryTitleDetail | undefined>>) => {
  const links = shallowRef<FileLinks[]>([]);
  const error = shallowRef<string>();
  const saving = shallowRef(false);

  // An album's tracks are the episodes of its one season.
  const loaderFor =
    (seasonId: LibraryTitleDetail['seasons'][number]['id'] | undefined) => async () =>
      seasonId === undefined
        ? []
        : (await api.files.createSeasonLinks({ params: { seasonId } })).files;
  const loadLinks = computed(() => loaderFor(detail.value?.seasons[0]?.id));

  watch(
    () => detail.value?.files.map(({ id }) => id).join(),
    async (files) => {
      links.value = [];
      if (!files) return;
      try {
        const loaded = await loadLinks.value();
        if (detail.value?.files.map(({ id }) => id).join() === files) links.value = loaded;
      } catch {
        // The player asks again when a track is played, and says so if that fails too.
      }
    },
    { immediate: true },
  );

  const save = async (link: () => Promise<Parameters<typeof saveFile>[0]>) => {
    saving.value = true;
    error.value = undefined;
    try {
      saveFile(await link());
    } catch (reason) {
      error.value = reason instanceof Error ? reason.message : 'The server could not be reached';
    } finally {
      saving.value = false;
    }
  };

  const saveTrack = (fileId: MediaFileId) =>
    save(async () => {
      const known = links.value.find(({ id }) => id === fileId);
      return known && !isExpired(known) ? known : api.files.createLinks({ params: { fileId } });
    });

  /** The whole album, as one ZIP. */
  const saveAlbum = () =>
    save(() => {
      const titleId = detail.value?.id;
      if (titleId === undefined) throw new Error('The album has not loaded');
      return api.files.createAlbumDownload({ params: { titleId } });
    });

  return { links, loadLinks, error, saving, saveTrack, saveAlbum };
};
