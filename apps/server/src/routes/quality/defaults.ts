import type { MediaType, QualityProfileId } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { defaultProfileName, defaultProfiles } from '@arrhub/search';
import { z } from 'zod';
import { generalSettingsKey, readSettings } from '../settings/general.js';

const kinds: MediaType[] = ['film', 'series', 'anime', 'music'];

// The types whose built-in profiles were added, so ones deleted since don't come back. Settings
// parse strictly, so this has its own key.
const addedKey = 'builtInQualityProfiles';
const AddedSchema = z.array(z.string());

/** Undefined on a server from before this was saved: then any profile means it had the video ones. */
const readAdded = (database: Database): readonly string[] =>
  database.settings.get(addedKey, AddedSchema) ??
  (database.qualityProfiles.list().length > 0 ? ['film', 'series', 'anime'] : []);

/**
 * Like Radarr and Sonarr, a server starts with their default profiles, and Lidarr-like ones for
 * music. A type that arrives in an update gets its own then, unless it already has a profile. Then
 * each type without a saved default, or whose default is gone, gets its built-in one, HD-1080p or
 * music's Any, if it still exists.
 */
export const addDefaultProfiles = (database: Database): void => {
  database.transaction(() => {
    const added = readAdded(database);
    const missing = kinds.filter((mediaType) => !added.includes(mediaType));
    const existing = database.qualityProfiles.list();
    for (const mediaType of missing) {
      if (existing.some((profile) => profile.mediaType === mediaType)) continue;
      for (const profile of defaultProfiles(mediaType)) database.qualityProfiles.create(profile);
    }
    if (missing.length > 0) database.settings.set(addedKey, [...added, ...missing]);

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
