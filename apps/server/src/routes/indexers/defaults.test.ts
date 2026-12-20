import { openMemoryDatabase } from '@arrhub/db';
import { builtInDefinitions } from '@arrhub/indexers';
import { describe, expect, it } from 'vitest';
import { addDefaultIndexers, defaultDefinitionIds } from './defaults.js';

describe('addDefaultIndexers', () => {
  it('adds the default public indexers once, so deleting them sticks', async () => {
    const definitions = await builtInDefinitions();
    const database = openMemoryDatabase();
    addDefaultIndexers(database, definitions);
    const added = database.indexers.list();
    expect(added.map(({ definitionId }) => definitionId).sort()).toEqual(
      [...defaultDefinitionIds].sort(),
    );
    expect(added.every(({ enabled, kind }) => enabled && kind === 'definition')).toBe(true);

    for (const { id } of added) database.indexers.delete(id);
    addDefaultIndexers(database, definitions);
    expect(database.indexers.list()).toEqual([]);
  });

  it('leaves an install that already has indexers alone', async () => {
    const database = openMemoryDatabase();
    database.indexers.create({
      name: 'Mine',
      kind: 'torznab',
      baseUrl: 'https://site.example/',
      enabled: true,
      priority: 1,
      minSeeders: 1,
      useFlareSolverr: false,
    });
    addDefaultIndexers(database, await builtInDefinitions());
    expect(database.indexers.list().map(({ name }) => name)).toEqual(['Mine']);
  });
});
