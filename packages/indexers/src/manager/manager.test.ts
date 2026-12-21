import { IndexerIdSchema, type Indexer, type IndexerProvider } from '@arrhub/contracts';
import { FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { describe, expect, it, vi } from 'vitest';
import { builtInDefinitions } from '../cardigann/builtin.js';
import { CardigannIndexer } from '../cardigann/cardigann.js';
import { DefinitionError } from '../cardigann/errors.js';
import { TorznabIndexer } from '../torznab/torznab.js';
import { HealthRecordingProvider } from './health.js';
import { createIndexerProvider, IndexerManager, type ProviderSettings } from './manager.js';

const idOf = (n: number) =>
  IndexerIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`);

const indexer = (n: number, fields: Partial<Indexer> = {}): Indexer => ({
  id: idOf(n),
  name: `Indexer ${String(n)}`,
  kind: 'torznab',
  baseUrl: `https://site${String(n)}.example/`,
  hasApiKey: false,
  enabled: true,
  priority: n,
  minSeeders: 1,
  useFlareSolverr: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...fields,
});

const counting = () => {
  const built: ProviderSettings[] = [];
  const createProvider = (settings: ProviderSettings): IndexerProvider => {
    if (settings.baseUrl.includes('broken')) throw new DefinitionError('bad address');
    built.push(settings);
    return new FakeIndexerProvider({ indexerId: settings.id });
  };
  return { built, manager: new IndexerManager({ definitions: new Map(), createProvider }) };
};

describe('createIndexerProvider', () => {
  it('builds Torznab and bundled definitions, and refuses an unknown definition', async () => {
    const definitions = await builtInDefinitions();
    const torznab = { id: idOf(1), kind: 'torznab', baseUrl: 'https://site.example/' } as const;
    expect(createIndexerProvider({ ...torznab, apiKey: 'k' }, definitions)).toBeInstanceOf(
      TorznabIndexer,
    );
    const nyaa = { ...torznab, kind: 'definition', definitionId: 'nyaasi' } as const;
    expect(createIndexerProvider(nyaa, definitions)).toBeInstanceOf(CardigannIndexer);
    expect(() => createIndexerProvider({ ...nyaa, definitionId: 'gone' }, definitions)).toThrow(
      DefinitionError,
    );
  });
});

describe('IndexerManager', () => {
  it('keeps providers whose settings are unchanged, so their rate limit carries on', () => {
    const { built, manager } = counting();
    manager.sync([{ indexer: indexer(1) }, { indexer: indexer(2), apiKey: 'a' }]);
    const first = manager.get(idOf(1));
    manager.sync([
      { indexer: indexer(1, { priority: 9, name: 'Renamed' }) },
      { indexer: indexer(2), apiKey: 'b' },
    ]);
    expect(manager.get(idOf(1))).toBe(first);
    expect(built.map(({ id, apiKey }) => [id, apiKey])).toEqual([
      [idOf(1), undefined],
      [idOf(2), 'a'],
      [idOf(2), 'b'],
    ]);
    expect(manager.providers().map(({ indexerId }) => indexerId)).toEqual([idOf(2), idOf(1)]);
  });

  it('builds a provider again when FlareSolverr is turned on or off', () => {
    const { built, manager } = counting();
    manager.sync([{ indexer: indexer(1) }]);
    manager.sync([{ indexer: indexer(1, { useFlareSolverr: true }) }]);
    expect(built.map(({ useFlareSolverr }) => useFlareSolverr)).toEqual([false, true]);
  });

  it('gives indexers that use FlareSolverr its address, read at search time', async () => {
    const definitions = await builtInDefinitions();
    const settings: { address?: string } = {};
    const manager = new IndexerManager({ definitions, flareSolverrUrl: () => settings.address });
    const rutor = {
      kind: 'definition',
      definitionId: 'rutor',
      baseUrl: 'https://rutor.test/',
    } as const;
    manager.sync([
      { indexer: indexer(1, { ...rutor, useFlareSolverr: true }) },
      { indexer: indexer(2, rutor) },
      { indexer: indexer(3, { useFlareSolverr: true }) },
    ]);
    const asked: string[] = [];
    vi.stubGlobal('fetch', (input: URL | string) => {
      const url = new URL(input);
      asked.push(url.host);
      return Promise.resolve(
        url.host === 'solver.test'
          ? Response.json({ status: 'ok', solution: { status: 200, response: '<html></html>' } })
          : new Response('', { status: 403, headers: { 'cf-mitigated': 'challenge' } }),
      );
    });
    try {
      const search = () =>
        manager.searchAll({ mediaType: 'film', kind: 'film', title: 'Heat', year: 1995 });
      const blocked = await search();
      expect(blocked.errors.map(({ error }) => (error as Error).message).sort()).toEqual([
        'Cloudflare blocked the request. Set the FlareSolverr address in Settings',
        'Cloudflare blocked the request. Set the FlareSolverr address in Settings',
        'Cloudflare blocked the request. Turn on FlareSolverr for this indexer',
      ]);
      settings.address = 'http://solver.test';
      await search();
      expect(asked.filter((host) => host === 'solver.test')).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leaves out disabled, deleted and broken indexers', () => {
    const { manager } = counting();
    manager.sync([{ indexer: indexer(1) }, { indexer: indexer(2) }]);
    const failed = manager.sync([
      { indexer: indexer(1, { enabled: false }) },
      { indexer: indexer(3, { baseUrl: 'https://broken.example/' }) },
    ]);
    expect(failed.map(({ indexerId }) => indexerId)).toEqual([idOf(3)]);
    expect(manager.providers()).toEqual([]);
  });

  it('records health when it has a store, and searches the enabled providers', async () => {
    const health = {
      getHealth: () => ({ indexerId: idOf(1), status: 'unknown', consecutiveFailures: 0 }) as const,
      saveHealth: () => undefined,
    };
    const manager = new IndexerManager({
      definitions: new Map(),
      health,
      createProvider: ({ id }) =>
        new FakeIndexerProvider({
          indexerId: id,
          capabilities: {
            categories: [{ id: 2000, name: 'Films', mediaTypes: ['film'], platforms: [] }],
            filmIds: [],
            episodeIds: [],
          },
        }),
    });
    manager.sync([{ indexer: indexer(1) }, { indexer: indexer(2, { enabled: false }) }]);
    expect(manager.get(idOf(1))).toBeInstanceOf(HealthRecordingProvider);
    const found = await manager.searchAll({ mediaType: 'film', kind: 'text', text: 'Heat' });
    expect(found.searched).toEqual([idOf(1)]);
  });
});
