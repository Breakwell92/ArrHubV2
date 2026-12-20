import { compareQuality, type Quality, type QualityProfile } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** Every quality, worst first, and the quality profiles. */
export const useQualityStore = defineStore('quality-settings', () => {
  const resource = useResource<{ qualities: Quality[]; profiles: QualityProfile[] }>(
    async (signal) => {
      const [qualities, profiles] = await Promise.all([
        api.quality.listQualities({ query: { pageSize: 200 }, signal }),
        api.quality.listProfiles({ query: { pageSize: 200 }, signal }),
      ]);
      return {
        qualities: [...qualities.items].sort(compareQuality),
        profiles: profiles.items,
      };
    },
  );

  /** Puts a saved profile in place of the old one, or adds it. */
  const keep = (profile: QualityProfile) => {
    const data = resource.data.value;
    if (!data) return;
    const others = data.profiles.filter(({ id }) => id !== profile.id);
    resource.set({
      ...data,
      profiles: [...others, profile].sort((a, b) => a.name.localeCompare(b.name)),
    });
  };

  const drop = (profileId: QualityProfile['id']) => {
    const data = resource.data.value;
    if (!data) return;
    resource.set({ ...data, profiles: data.profiles.filter(({ id }) => id !== profileId) });
  };

  return { ...resource, keep, drop };
});
