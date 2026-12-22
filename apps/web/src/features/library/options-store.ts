import type { MediaType } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import { isAdmin } from '@/stores/session';

/**
 * Quality profiles and media folders, for adding a title and for its detail. A member doesn't see
 * the folders and defaults, which the server uses for whatever is left out.
 */
export const useLibraryOptionsStore = defineStore('library-options', () => {
  const resource = useResource(async (signal) => {
    const [profiles, settings] = await Promise.all([
      api.quality.listProfiles({ query: { pageSize: 200 }, signal }),
      isAdmin.value ? api.settings.get({ signal }) : undefined,
    ]);
    return {
      profiles: profiles.items,
      mediaFolders: settings?.mediaFolders ?? [],
      defaultQualityProfiles: settings?.defaultQualityProfiles,
    };
  });

  /** The folders for one media type. The first is its default. */
  const foldersFor = (mediaType: MediaType) =>
    (resource.data.value?.mediaFolders ?? [])
      .filter((folder) => folder.mediaType === mediaType)
      .map(({ path }) => path);

  return { ...resource, foldersFor };
});
