import type { Database } from '@arrhub/db';
import type { CardigannDefinition } from '@arrhub/indexers';
import { z } from 'zod';

/** Knaben, RuTor, The Pirate Bay, YTS, nekoBT and Nyaa. Public, with no account. */
export const defaultDefinitionIds = ['knaben', 'rutor', 'thepiratebay', 'yts', 'nekobt', 'nyaasi'];

const addedKey = 'indexers.defaultsAdded';

/**
 * A fresh install starts with the default public indexers, enabled. It happens once, so deleting
 * them all doesn't bring them back. It only writes rows: nothing is asked of the sites.
 */
export const addDefaultIndexers = (
  database: Database,
  definitions: ReadonlyMap<string, CardigannDefinition>,
): void => {
  database.transaction(() => {
    if (database.settings.get(addedKey, z.boolean())) return;
    if (database.indexers.list().length === 0) {
      for (const id of defaultDefinitionIds) {
        const definition = definitions.get(id);
        const baseUrl = definition?.links[0];
        if (!definition || !baseUrl) continue;
        database.indexers.create({
          name: definition.name,
          kind: 'definition',
          definitionId: id,
          baseUrl,
          enabled: true,
          priority: 25,
          minSeeders: 1,
          useFlareSolverr: false,
        });
      }
    }
    database.settings.set(addedKey, true);
  });
};
