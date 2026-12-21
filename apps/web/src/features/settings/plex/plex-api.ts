import type { PlexConfig, PlexTestResult, UpdatePlex } from '@arrhub/contracts';
import { api } from '@/api';

export type { PlexConfig, PlexSection, PlexTestResult, UpdatePlex } from '@arrhub/contracts';

// An object, so tests can replace one call.
export const plexApi = {
  get: (): Promise<PlexConfig> => api.plex.get(),
  save: (body: UpdatePlex): Promise<PlexConfig> => api.plex.update({ body }),
  test: (body: UpdatePlex): Promise<PlexTestResult> => api.plex.test({ body }),
};
