import type { AiConfig } from '@arrhub/contracts';
import { defineStore } from 'pinia';
import { api } from '@/api';
import { useResource } from '@/stores/_base/resource';
import type { BodyOf } from '../_shared/body';

export type AiConfigChanges = BodyOf<typeof api.ai.updateSettings>;

/** The AI settings. Endpoint keys never come back, only whether one is saved. */
export const useAiSettingsStore = defineStore('ai-settings', () => {
  const resource = useResource<AiConfig>((signal) => api.ai.getSettings({ signal }));

  /** Sends only what changed. What the server answers replaces what is shown. */
  const update = async (body: AiConfigChanges) => {
    const saved = await api.ai.updateSettings({ body });
    resource.set(saved);
    return saved;
  };

  return { ...resource, update };
});
