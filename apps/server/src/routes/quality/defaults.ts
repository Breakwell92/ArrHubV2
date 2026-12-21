import type { MediaType, QualityProfileId } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { defaultProfileName, defaultProfiles } from '@arrhub/search';
import { generalSettingsKey, readSettings } from '../settings/general.js';

const kinds: MediaType[] = ['film', 'series', 'anime', 'music'];

/**
 * Like Radarr and Sonarr, a server with no profiles starts with theirs, and Lidarr-like ones for
 * music. Then each type without a saved default, or whose default is gone, gets its built-in one,
 * HD-1080p or music's Any, if it still exists. A server whose profiles predate music has none for
 * it, and its albums use the built-in Any until one is made.
 */
export const addDefaultProfiles = (database: Database): void => {
  database.transaction(() => {
    if (database.qualityProfiles.list().length === 0) {
      for (const profile of kinds.flatMap(defaultProfiles))
        database.qualityProfiles.create(profile);
    }

    const profiles = database.qualityProfiles.list();
    const settings = readSettings(database);
    const chosen: Partial<Record<MediaType, QualityProfileId>> = {};
    for (const mediaType of kinds) {
      const saved = settings.defaultQualityProfiles[mediaType];
      if (saved !== undefined && profiles.some(({ id }) => id === saved)) continue;
      const name = defaultProfileName(mediaType);
      const builtIn = profiles.find(
        (profile) => profile.mediaType === mediaType && profile.name === name,
      );
      if (builtIn) chosen[mediaType] = builtIn.id;
    }
    if (Object.keys(chosen).length === 0) return;
    database.settings.set(generalSettingsKey, {
      ...settings,
      defaultQualityProfiles: { ...settings.defaultQualityProfiles, ...chosen },
    });
  });
};
