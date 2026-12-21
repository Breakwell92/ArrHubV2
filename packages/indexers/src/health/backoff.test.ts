import { IndexerIdSchema, PluginError, type IndexerHealth } from '@arrhub/contracts';
import { FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IndexerManager } from '../manager/manager.js';
import type { HealthStore } from '../manager/health.js';
import { backedOffUntil, BackedOffError, backoffMs, defaultBackoff } from './backoff.js';
import { HealthTracker } from './tracker.js';

const indexerId = IndexerIdSchema.parse('00000000-0000-4000-8000-000000000001');
const minute = 60_000;
const query = { mediaType: 'film', kind: 'text', text: 'Heat' } as const;

const failing = (consecutiveFailures: number, lastFailureAt: string): IndexerHealth => ({
  indexerId,
  status: 'failing',
  consecutiveFailures,
  lastFailureAt,
  lastError: 'no answer',
});

describe('backoffMs', () => {
  it('waits for three failures in a row, then grows to a day', () => {
    expect([0, 1, 2].map((count) => backoffMs(count))).toEqual([0, 0, 0]);
    expect([3, 4, 5, 6].map((count) => backoffMs(count) / minute)).toEqual([5, 15, 30, 60]);
    expect(backoffMs(10) / minute).toBe(1440);
    expect(backoffMs(99) / minute).toBe(1440);
  });

  it('follows its policy', () => {
    expect(backoffMs(1, { afterFailures: 1, stepsMs: [1000] })).toBe(1000);
    expect(backoffMs(5, { afterFailures: 1, stepsMs: [] })).toBe(0);
  });
});

describe('backedOffUntil', () => {
  const at = '2026-12-20T10:00:00.000Z';

  it('counts from the latest failure', () => {
    const until = backedOffUntil(failing(3, at), new Date('2026-12-20T10:04:00.000Z'));
    expect(until?.toISOString()).toBe('2026-12-20T10:05:00.000Z');
    expect(backedOffUntil(failing(3, at), new Date('2026-12-20T10:05:00.000Z'))).toBeUndefined();
  });

  it('never backs off a healthy indexer or one with few failures', () => {
    const soon = new Date('2026-12-20T10:00:01.000Z');
    expect(backedOffUntil(failing(2, at), soon)).toBeUndefined();
    const healthy: IndexerHealth = { indexerId, status: 'healthy', consecutiveFailures: 0 };
    expect(backedOffUntil(healthy, soon)).toBeUndefined();
  });
});

describe('the manager with a backoff', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-20T10:00:00.000Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = () => {
    let health: IndexerHealth = { indexerId, status: 'unknown', consecutiveFailures: 0 };
    const store: HealthStore = {
      getHealth: () => health,
      saveHealth: (next) => {
        health = next;
      },
    };
    const tracker = new HealthTracker(store);
    const inner = new FakeIndexerProvider({
      indexerId,
      capabilities: {
        categories: [{ id: 2000, name: 'Movies', mediaTypes: ['film'], platforms: [] }],
        filmIds: [],
        episodeIds: [],
      },
    });
    const manager = new IndexerManager({
      definitions: new Map(),
      health: tracker,
      backoff: defaultBackoff,
      createProvider: () => inner,
    });
    manager.sync([
      {
        indexer: {
          id: indexerId,
          name: 'Example',
          kind: 'torznab',
          baseUrl: 'https://indexer.example/api',
          hasApiKey: false,
          enabled: true,
          priority: 1,
          minSeeders: 0,
          useFlareSolverr: false,
          createdAt: '2026-12-20T09:00:00.000Z',
          updatedAt: '2026-12-20T09:00:00.000Z',
        },
      },
    ]);
    const searches = () => inner.calls.filter(({ method }) => method === 'search').length;
    return { inner, manager, tracker, health: () => health, searches };
  };

  it('skips an indexer after three failures in a row, and tries it again once the backoff ends', async () => {
    const { inner, manager, tracker, health, searches } = setup();
    inner.fail('search', new PluginError('unreachable', 'no answer'));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { errors } = await manager.searchAll(query);
      expect(errors[0]?.error.message).toBe('no answer');
    }
    expect(health()).toMatchObject({ consecutiveFailures: 3, status: 'failing' });
    expect(searches()).toBe(3);

    // Skipped, and not counted as a fourth failure.
    const skipped = await manager.searchAll(query);
    expect(skipped.errors[0]?.error).toBeInstanceOf(BackedOffError);
    expect(searches()).toBe(3);
    expect(health().consecutiveFailures).toBe(3);
    expect(tracker.stats(indexerId)).toMatchObject({ attempts: 3, failures: 3, successRate: 0 });

    // Five minutes on, it is asked again. Another failure backs it off for 15 minutes.
    vi.advanceTimersByTime(5 * minute);
    await manager.searchAll(query);
    expect(searches()).toBe(4);
    vi.advanceTimersByTime(14 * minute);
    await manager.searchAll(query);
    expect(searches()).toBe(4);
    vi.advanceTimersByTime(minute);
    inner.recover('search');
    const { errors } = await manager.searchAll(query);
    expect(errors).toEqual([]);
    expect(searches()).toBe(5);
    expect(health()).toMatchObject({ status: 'healthy', consecutiveFailures: 0 });
    expect(tracker.stats(indexerId)).toMatchObject({ attempts: 5, successes: 1, successRate: 0.2 });
  });

  it('still tests a backed-off indexer, and an answer ends the backoff', async () => {
    const { inner, manager, health, searches } = setup();
    inner.fail('search', new PluginError('unreachable', 'no answer'));
    for (let attempt = 0; attempt < 3; attempt += 1) await manager.searchAll(query);
    inner.recover('search');

    await manager.get(indexerId)?.test();
    expect(health().status).toBe('healthy');
    await manager.searchAll(query);
    expect(searches()).toBe(4);
  });

  it('reaches every indexer without a backoff', async () => {
    const inner = new FakeIndexerProvider({ indexerId });
    let health: IndexerHealth = failing(9, new Date().toISOString());
    const manager = new IndexerManager({
      definitions: new Map(),
      health: { getHealth: () => health, saveHealth: (next) => (health = next) },
      createProvider: () => inner,
    });
    manager.sync([
      {
        indexer: {
          id: indexerId,
          name: 'Example',
          kind: 'torznab',
          baseUrl: 'https://indexer.example/api',
          hasApiKey: false,
          enabled: true,
          priority: 1,
          minSeeders: 0,
          useFlareSolverr: false,
          createdAt: '2026-12-20T09:00:00.000Z',
          updatedAt: '2026-12-20T09:00:00.000Z',
        },
      },
    ]);
    await manager.get(indexerId)?.search(query);
    expect(inner.calls.map(({ method }) => method)).toEqual(['search']);
  });
});
