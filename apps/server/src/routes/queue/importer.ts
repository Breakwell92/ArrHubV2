import { SettingsSchema } from '@arrhub/contracts';
import type { MediaType } from '@arrhub/contracts';
import { Importer } from '@arrhub/importer';
import type { ImporterDeps } from '@arrhub/importer';
import { OrchestratorError } from '@arrhub/search';
import { z } from 'zod';
import type { FeatureContext } from '../../app/feature.js';
import { gameDetailsOf, withGameDetailsIn } from '../library/games/details.js';
import { orchestratorOf } from '../search/orchestrator.js';
import { createLanguageCheck } from './language-check.js';
import type { LanguageCheckOptions } from './language-check.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Runs the language engine's stage 5 on each import, before anything reaches the library. */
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

/**
 * The server's importer, with the language engine's post-download check as its hook. `deps` and
 * `languageCheck` are for tests.
 */
export const createImporter = (
  context: FeatureContext,
  deps: Partial<ImporterDeps> = {},
  languageCheck: LanguageCheckOptions = {},
): Importer => {
  const { database, registry, events, config, log } = context;
  const general = () => database.settings.get(generalSettingsKey, ImporterSettingsSchema) ?? {};
  return new Importer({
    store: withGameDetailsIn(database, gameDetailsOf(context)),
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
    hook: createLanguageCheck(context, languageCheck),
    ...deps,
  });
};
