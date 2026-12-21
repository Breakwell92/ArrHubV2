import { stat } from 'node:fs/promises';
import type { LibraryTitleDetail, QualityProfile } from '@arrhub/contracts';
import type { ImportTarget } from '@arrhub/migrate-arr';
import type { FastifyRequest } from 'fastify';
import type { FeatureContext } from '../../app/feature.js';
import { configuredMediaRoots, readSettings } from '../settings/general.js';

type Definitions = { id: string; name: string; links: readonly string[] }[];

/** The message of a problem answer, with the first field that is wrong. */
const problemMessage = (body: string, status: number) => {
  try {
    const problem = JSON.parse(body) as {
      title?: string;
      detail?: string;
      errors?: { path: string; message: string }[];
    };
    const [first] = problem.errors ?? [];
    return (
      problem.detail ??
      (first
        ? `${first.path}: ${first.message}`
        : (problem.title ?? `It failed with ${String(status)}`))
    );
  } catch {
    return `It failed with ${String(status)}`;
  }
};

/**
 * V2 as the import sees it. Changes go through the server's own routes, as the caller, so an
 * imported title, profile, indexer or folder is checked and made exactly as the app makes one.
 * The language preference and existing files have no route yet, so they use the repositories.
 */
export const createTarget = (
  { app, database, config, registry }: FeatureContext,
  request: FastifyRequest,
  definitions: Definitions,
): ImportTarget => {
  const { authorization } = request.headers;
  const send = async <T>(method: 'POST' | 'PATCH', url: string, payload: object): Promise<T> => {
    const response = await app.inject({
      method,
      url,
      payload,
      headers: authorization === undefined ? {} : { authorization },
    });
    if (response.statusCode >= 400) {
      throw new Error(problemMessage(response.body, response.statusCode));
    }
    return (response.body ? response.json() : undefined) as T;
  };

  return {
    state: () =>
      Promise.resolve({
        titles: database.titles.list(),
        qualityProfiles: database.qualityProfiles.list(),
        indexers: database.indexers.list(),
        mediaFolders: readSettings(database).mediaFolders,
        configuredRoots: configuredMediaRoots(config),
        definitions,
        canLookUp: {
          film: registry.metadata.get('tmdb') !== undefined,
          series: registry.metadata.get('tmdb') !== undefined,
        },
      }),
    children: (titleId) => ({
      seasons: database.seasons.listByTitle(titleId),
      episodes: database.episodes.listByTitle(titleId),
    }),
    hasFile: (path) => database.files.findByPath(path) !== undefined,
    fileExists: async (path) =>
      stat(path).then(
        (found) => found.isFile(),
        () => false,
      ),

    addMediaFolder: async (folder) => {
      const { mediaFolders } = readSettings(database);
      await send('PATCH', '/api/settings', { mediaFolders: [...mediaFolders, folder] });
    },
    createProfile: async (profile) =>
      (await send<QualityProfile>('POST', '/api/quality/profiles', profile)).id,
    updateProfile: async (id, profile) => {
      await send('PATCH', `/api/quality/profiles/${id}`, {
        allowedQualities: profile.allowedQualities,
        preferredQualities: null,
        sizeLimits: profile.sizeLimits,
        upgradeUntilQuality: profile.upgradeUntilQuality ?? null,
        allowUpgrades: profile.allowUpgrades,
      });
    },
    createIndexer: async (indexer) => {
      await send('POST', '/api/indexers', indexer);
    },
    updateIndexer: async (id, changes) => {
      await send('PATCH', `/api/indexers/${id}`, changes);
    },
    addTitle: async (title) => {
      const added = await send<LibraryTitleDetail>('POST', '/api/library', {
        ...title,
        searchNow: false,
      });
      return { id: added.id, seasons: added.seasons, episodes: added.episodes };
    },
    updateTitle: async (id, changes) => {
      await send('PATCH', `/api/library/${id}`, changes);
    },
    setSeasonMonitored: async (titleId, seasonId, monitored) => {
      await send('PATCH', `/api/library/${titleId}/seasons/${seasonId}`, { monitored });
    },
    setLanguagePreference: async (titleId, languagePreference) => {
      if (!database.titles.update(titleId, { languagePreference }))
        throw new Error('No such title');
      return Promise.resolve();
    },
    recordFile: async (file) => {
      database.files.create(file);
      return Promise.resolve();
    },
  };
};
