import { SettingsSchema } from '@arrhub/contracts';
import type { MediaType } from '@arrhub/contracts';
import { Importer } from '@arrhub/importer';
import type { ImporterDeps } from '@arrhub/importer';
import { OrchestratorError } from '@arrhub/search';
import { z } from 'zod';
import type { FeatureContext } from '../../app/feature.js';
import { orchestratorOf } from '../search/orchestrator.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** In phase 2 the language engine plugs its stage 5 in with `importer.useHook`. */
    importer: Importer;
  }
}

/**
 * Where the general settings are kept, once their routes are built. Only the parts the importer
 * reads are checked here.
 */
export const generalSettingsKey = 'general';

const ImporterSettingsSchema = z.looseObject({
  pathMappings: SettingsSchema.shape.pathMappings.optional(),
  mediaFolders: SettingsSchema.shape.mediaFolders.optional(),
});

/** The server's importer. `deps` is for tests. */
export const createImporter = (
  context: FeatureContext,
  deps: Partial<ImporterDeps> = {},
): Importer => {
  const { database, registry, events, config, log } = context;
  const general = () => database.settings.get(generalSettingsKey, ImporterSettingsSchema) ?? {};
  return new Importer({
    store: database,
    modules: registry.mediaTypes,
    client: () => registry.downloadClient,
    settings: () => {
      const { pathMappings = [], mediaFolders = [] } = general();
      return {
        pathMappings,
        mediaRoots: config.mediaRoots,
        rootFolder: (mediaType: MediaType) =>
          mediaFolders.find((folder) => folder.mediaType === mediaType)?.path,
      };
    },
    events,
    searchAgain: (target) => {
      try {
        orchestratorOf(context).startAutomatic(target);
      } catch (error) {
        if (!(error instanceof OrchestratorError)) throw error;
        log.warn({ err: error, ...target }, 'could not search again');
      }
    },
    log: log.child({ part: 'importer' }),
    ...deps,
  });
};
