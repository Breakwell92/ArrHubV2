import { beforeEach, describe, expect, it } from 'vitest';
import { contextOf, openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import { sighting } from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

const input = {
  name: 'Knaben',
  kind: 'torznab' as const,
  baseUrl: 'https://indexer.example/api',
  enabled: true,
  priority: 10,
  minSeeders: 1,
  useFlareSolverr: false,
};
const secret = 'very-secret-key';

describe('IndexerRepository', () => {
  it('gives the API key only when asked for it by name', () => {
    const indexer = database.indexers.create({ ...input, apiKey: secret });
    expect(indexer).toEqual({
      ...input,
      id: indexer.id,
      hasApiKey: true,
      createdAt: indexer.createdAt,
      updatedAt: indexer.updatedAt,
    });
    expect(database.indexers.get(indexer.id)).toEqual(indexer);
    expect(database.indexers.list()).toEqual([indexer]);
    expect(database.indexers.getApiKey(indexer.id)).toBe(secret);
  });

  it('keeps the API key when other fields change, and clears it on null', () => {
    const { id } = database.indexers.create({ ...input, apiKey: secret });
    expect(database.indexers.update(id, { enabled: false })).toMatchObject({
      enabled: false,
      hasApiKey: true,
    });
    expect(database.indexers.getApiKey(id)).toBe(secret);
    expect(database.indexers.update(id, { apiKey: 'new' })?.hasApiKey).toBe(true);
    expect(database.indexers.getApiKey(id)).toBe('new');
    expect(database.indexers.update(id, { apiKey: null })?.hasApiKey).toBe(false);
    expect(database.indexers.getApiKey(id)).toBeUndefined();
    expect(database.indexers.get(id)?.hasApiKey).toBe(false);
  });

  it('counts an empty API key as none', () => {
    const indexer = database.indexers.create({ ...input, apiKey: '' });
    expect(database.indexers.get(indexer.id)?.hasApiKey).toBe(false);
  });

  it('never puts a secret in a database error', () => {
    contextOf(database).db.$client.exec('drop table indexers');
    let message = '';
    try {
      database.indexers.create({ ...input, apiKey: secret });
    } catch (error) {
      message = `${String(error)} ${JSON.stringify(error)} ${String((error as Error).cause)}`;
    }
    expect(message).toContain('indexers');
    expect(message).not.toContain(secret);
  });

  it('lists in the order they are tried', () => {
    const last = database.indexers.create({ ...input, priority: 20 });
    const b = database.indexers.create({ ...input, name: 'b' });
    const a = database.indexers.create({ ...input, name: 'A' });
    expect(database.indexers.list()).toEqual([a, b, last]);
  });

  it('remembers health', () => {
    const { id } = database.indexers.create(input);
    expect(database.indexers.getHealth(id)).toEqual({
      indexerId: id,
      status: 'unknown',
      consecutiveFailures: 0,
    });
    database.indexers.saveHealth({
      indexerId: id,
      status: 'failing',
      consecutiveFailures: 2,
      lastFailureAt: '2026-01-02T03:04:05.000Z',
      lastError: 'Timed out',
    });
    const healthy = {
      indexerId: id,
      status: 'healthy' as const,
      consecutiveFailures: 0,
      lastSuccessAt: '2026-01-02T04:04:05.000Z',
      responseMs: 640,
    };
    database.indexers.saveHealth(healthy);
    expect(database.indexers.getHealth(id)).toEqual(healthy);
  });

  it('can be deleted while its releases stay', () => {
    const { id } = database.indexers.create(input);
    database.indexers.saveHealth({ indexerId: id, status: 'healthy', consecutiveFailures: 0 });
    const release = database.releases.record({ ...sighting, indexerId: id });
    expect(database.indexers.delete(id)).toBe(true);
    expect(database.indexers.getHealth(id).status).toBe('unknown');
    expect(database.releases.get(release.id)).toEqual(release);
  });
});
