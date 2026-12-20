import type { MediaType } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** Quality profiles and media folders, for adding a title and for its detail. */
export const useLibraryOptionsStore = defineStore('library-options', () => {
  const resource = useResource(async (signal) => {
    const [profiles, settings] = await Promise.all([
      api.quality.listProfiles({ query: { pageSize: 200 }, signal }),
      api.settings.get({ signal }),
    ]);
    return {
      profiles: profiles.items,
      mediaFolders: settings.mediaFolders,
      defaultQualityProfiles: settings.defaultQualityProfiles,
    };
  });

  /** The folders for one media type. The first is its default. */
  const foldersFor = (mediaType: MediaType) =>
    (resource.data.value?.mediaFolders ?? [])
      .filter((folder) => folder.mediaType === mediaType)
      .map(({ path }) => path);

  return { ...resource, foldersFor };
});
