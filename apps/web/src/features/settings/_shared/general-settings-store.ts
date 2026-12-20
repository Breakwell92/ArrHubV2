import type { Settings } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import type { BodyOf } from './body';

type SettingsChanges = BodyOf<typeof api.settings.update>;

/**
 * The general settings (the server's 'general' key): media folders, path mappings, default
 * quality profiles, FlareSolverr and seeding. Several pages show a part of them.
 */
export const useGeneralSettingsStore = defineStore('general-settings', () => {
  const resource = useResource<Settings>((signal) => api.settings.get({ signal }));

  /** Sends only what changed. What the server answers replaces what is shown. */
  const update = async (body: SettingsChanges) => {
    const saved = await api.settings.update({ body });
    resource.set(saved);
    return saved;
  };

  return { ...resource, update };
});
