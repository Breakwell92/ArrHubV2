import { blocklistRoutes, SettingsSchema } from '@arrhub/contracts';
import { FailureHandler, FileTypeCheck, SeedingCleaner } from '@arrhub/importer';
import type { FailureDeps, FailureTimeouts } from '@arrhub/importer';
import { OrchestratorError } from '@arrhub/search';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { generalSettingsKey } from '../queue/importer.js';
import { orchestratorOf } from '../search/orchestrator.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The language engine calls `failures.failRelease` in phase 2 for a wrong-language file. */
    failures: FailureHandler;
    fileTypes: FileTypeCheck;
  }
}

/** How often ArrHub's downloads are checked for stalls and errors. */
export const checkFailuresEveryMs = 60_000;
/** How often grabs are checked for unwanted file types. A grab waits for it to start downloading. */
export const checkFileTypesEveryMs = 5_000;
/** How often finished torrents are checked against the seeding target. */
export const checkSeedingEveryMs = 5 * 60_000;

const SeedSettingsSchema = z.looseObject({
  seedRatio: SettingsSchema.shape.seedRatio,
  seedMinutes: SettingsSchema.shape.seedMinutes,
  pathMappings: SettingsSchema.shape.pathMappings.optional(),
});

/** `deps` and `timeouts` are for tests. */
export const createBlocklistFeature = (
  deps: Partial<FailureDeps> = {},
  timeouts: Partial<FailureTimeouts> = {},
): Feature =>
  defineFeature((context) => {
    const { route, jobs, database, registry, events, log, app } = context;
    const general = () => database.settings.get(generalSettingsKey, SeedSettingsSchema) ?? {};
    const shared = {
      store: database,
      client: () => registry.downloadClient,
      events,
      log: log.child({ part: 'failures' }),
    };
    const failures = new FailureHandler(
      {
        ...shared,
        searchAgain: (target) => {
          try {
            orchestratorOf(context).startAutomatic(target);
          } catch (error) {
            if (!(error instanceof OrchestratorError)) throw error;
            log.warn({ err: error, ...target }, 'could not search again');
          }
        },
        ...deps,
      },
      timeouts,
    );
    const seeding = new SeedingCleaner({
      ...shared,
      target: () => {
        const { seedRatio, seedMinutes } = general();
        return {
          ...(seedRatio !== undefined && { seedRatio }),
          ...(seedMinutes !== undefined && { seedMinutes }),
        };
      },
      pathMappings: () => general().pathMappings ?? [],
      ...deps,
    });
    const fileTypes = new FileTypeCheck({ ...shared, ...deps, failures });
    app.decorate('failures', failures);
    app.decorate('fileTypes', fileTypes);
    jobs.every(checkFileTypesEveryMs, {
      name: 'file-types.check',
      run: ({ signal }) => fileTypes.check({ signal }),
    });
    jobs.every(checkFailuresEveryMs, {
      name: 'failures.check',
      run: ({ signal }) => failures.check({ signal }),
    });
    jobs.every(checkSeedingEveryMs, {
      name: 'seeding.check',
      run: ({ signal }) => seeding.check({ signal }),
    });

    route(blocklistRoutes.list).handle(({ query }) => {
      const entries = database.blocklist
        .list()
        .filter(
          (entry) =>
            (query.reason === undefined || query.reason.includes(entry.reason)) &&
            (query.titleId === undefined || entry.titleId === query.titleId),
        );
      // Stored newest first.
      if (query.sort === 'createdAt') entries.reverse();
      if (query.sort.endsWith('releaseName')) {
        const direction = query.sort.startsWith('-') ? -1 : 1;
        entries.sort((a, b) => direction * a.releaseName.localeCompare(b.releaseName));
      }
      const start = (query.page - 1) * query.pageSize;
      return { items: entries.slice(start, start + query.pageSize), total: entries.length };
    });

    route(blocklistRoutes.remove).handle(({ params }) => {
      if (!database.blocklist.delete(params.blocklistEntryId)) {
        fail(404, 'No such blocklist entry');
      }
    });
  });

export default createBlocklistFeature();
