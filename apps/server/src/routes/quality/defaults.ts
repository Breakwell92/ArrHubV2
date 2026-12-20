import type { MediaType } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { defaultProfiles } from '@arrhub/search';

const kinds: MediaType[] = ['film', 'series', 'anime'];

/** Like Radarr and Sonarr, a server with no profiles starts with theirs. */
export const addDefaultProfiles = (database: Database): void => {
  database.transaction(() => {
    if (database.qualityProfiles.list().length > 0) return;
    for (const profile of kinds.flatMap(defaultProfiles)) database.qualityProfiles.create(profile);
  });
};
