import { settingsRoutes } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { attentionListOf } from '../attention/list.js';
import {
  applySettingsUpdate,
  configuredMediaRoots,
  generalSettingsKey,
  readSettings,
} from './general.js';
import { checkLibraryFolders, setUpLibraryFolders } from './library-folders.js';
import type { ListFolders } from './library-folders.js';

export interface SettingsOptions {
  /** For tests: how the folders in a media root are listed. */
  listFolders?: ListFolders;
}

/**
 * The general settings: media folders, path mappings, default profiles, seeding and more. On start,
 * a film, series or anime with no media folder gets one found in the media roots, and Needs
 * attention asks for any that is still missing until one is saved.
 */
export const createSettingsFeature = ({ listFolders }: SettingsOptions = {}): Feature =>
  defineFeature((context) => {
    const { route, database, config, app, log } = context;
    const attention = attentionListOf(context);
    const check = () => {
      checkLibraryFolders(database, attention());
    };

    // Once every feature is in, so the item reaches the attention feature's list. Not awaited, so
    // a slow disk doesn't hold up the start; closing waits for it.
    let setup: Promise<void> | undefined;
    app.addHook('onReady', (done) => {
      setup = setUpLibraryFolders({
        roots: configuredMediaRoots(config),
        database,
        log,
        ...(listFolders && { list: listFolders }),
      })
        .then(check)
        .catch((error: unknown) => {
          log.error({ err: error }, 'Setting up the library folders failed');
        });
      done();
    });
    app.addHook('onClose', async () => {
      await setup;
    });

    route(settingsRoutes.get).handle(() => readSettings(database));

    route(settingsRoutes.update).handle(({ body }) => {
      const next = applySettingsUpdate(readSettings(database), body, {
        roots: configuredMediaRoots(config),
        profileType: (id) => {
          const profile = database.qualityProfiles.get(id);
          return profile && (profile.mediaType ?? null);
        },
      });
      database.settings.set(generalSettingsKey, next);
      check();
      return next;
    });
  });

export default createSettingsFeature();
