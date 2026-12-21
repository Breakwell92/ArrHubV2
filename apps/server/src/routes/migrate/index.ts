import { migrateRoutes } from '@arrhub/contracts';
import { builtInDefinitions } from '@arrhub/indexers';
import { dryRun, runImport } from '@arrhub/migrate-arr';
import { defineFeature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { createTarget } from './target.js';

/**
 * Imports settings and the library from Radarr, Sonarr and Prowlarr. It only ever sends them GET
 * requests. Their API keys are used for the one request and are never stored or logged.
 */
export default defineFeature(async (context) => {
  const { route, log } = context;
  const definitions = [...(await builtInDefinitions()).values()].map(({ id, name, links }) => ({
    id,
    name,
    links,
  }));
  let running = false;

  route(migrateRoutes.arrDryRun).handle(async ({ body }, request) =>
    dryRun(body, createTarget(context, request, definitions)),
  );

  route(migrateRoutes.arrImport).handle(async ({ body }, request) => {
    if (running) fail(409, 'An import is already running');
    running = true;
    try {
      const result = await runImport(body, createTarget(context, request, definitions));
      const { added, updated, failed } = result;
      log.info({ added, updated, failed: failed.length }, 'imported from the *arr apps');
      return result;
    } finally {
      running = false;
    }
  });
});
