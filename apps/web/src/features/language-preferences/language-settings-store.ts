import type { LanguageSettings } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';

/** The default language preferences and the confidence threshold, for a title and for Settings. */
export const useLanguageSettingsStore = defineStore('language-settings', () => {
  const resource = useResource<LanguageSettings>((signal) => api.language.getSettings({ signal }));

  /** Sends only what changed. What the server answers replaces what is shown. */
  const update = async (body: Partial<LanguageSettings>) => {
    const saved = await api.language.updateSettings({ body });
    resource.set(saved);
    return saved;
  };

  return { ...resource, update };
});
