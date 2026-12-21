import { settingsRoutes } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import {
  applySettingsUpdate,
  configuredMediaRoots,
  generalSettingsKey,
  readSettings,
} from './general.js';

/** The general settings: media folders, path mappings, default profiles, seeding and more. */
export default defineFeature(({ route, database, config }) => {
  route(settingsRoutes.get).handle(() => readSettings(database));

  route(settingsRoutes.update).handle(({ body }) => {
    const next = applySettingsUpdate(readSettings(database), body, {
      roots: configuredMediaRoots(config),
      profileExists: (id) => database.qualityProfiles.get(id) !== undefined,
    });
    database.settings.set(generalSettingsKey, next);
    return next;
  });
});
