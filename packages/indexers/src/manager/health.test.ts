import { IndexerIdSchema, PluginError, type IndexerHealth } from '@arrhub/contracts';
import { FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { describe, expect, it } from 'vitest';
import { HealthRecordingProvider, nextHealth, type HealthStore } from './health.js';

const indexerId = IndexerIdSchema.parse('00000000-0000-4000-8000-000000000001');
const now = new Date('2026-12-20T10:00:00.000Z');

const memoryStore = () => {
  const saved: IndexerHealth[] = [];
  const store: HealthStore = {
    getHealth: (id) => saved.at(-1) ?? { indexerId: id, status: 'unknown', consecutiveFailures: 0 },
    saveHealth: (health) => saved.push(health),
  };
  return { store, saved };
};

const setup = () => {
  const inner = new FakeIndexerProvider({ indexerId });
  const { store, saved } = memoryStore();
  return { inner, saved, provider: new HealthRecordingProvider(inner, store, () => now) };
};

describe('nextHealth', () => {
  const unknown: IndexerHealth = { indexerId, status: 'unknown', consecutiveFailures: 0 };

  it('counts failures in a row, and clears them on an answer', () => {
    const once = nextHealth(unknown, { ok: false, message: 'refused' }, 'T1');
    const twice = nextHealth(once, { ok: false, message: 'timed out' }, 'T2');
    expect(twice).toEqual({
      indexerId,
      status: 'failing',
      consecutiveFailures: 2,
      lastFailureAt: 'T2',
      lastError: 'timed out',
    });
    expect(nextHealth(twice, { ok: true, responseMs: 812.4 }, 'T3')).toEqual({
      indexerId,
      status: 'healthy',
      consecutiveFailures: 0,
      lastSuccessAt: 'T3',
      lastFailureAt: 'T2',
      responseMs: 812,
    });
  });
});

describe('HealthRecordingProvider', () => {
  it('records the time of each search and each failure', async () => {
    const { inner, saved, provider } = setup();
    await provider.search({ mediaType: 'film', kind: 'text', text: 'Heat' });
    expect(saved.at(-1)).toMatchObject({ status: 'healthy', lastSuccessAt: now.toISOString() });
    expect(saved.at(-1)?.responseMs).toBeGreaterThanOrEqual(0);

    inner.fail('test', new PluginError('auth', 'the API key was refused'));
    await expect(provider.test()).rejects.toThrow('refused');
    expect(saved.at(-1)).toMatchObject({ status: 'failing', lastError: 'the API key was refused' });

    inner.fail('getCapabilities', new PluginError('unreachable', 'no answer'));
    await expect(provider.getCapabilities()).rejects.toThrow();
    expect(saved.at(-1)).toMatchObject({ consecutiveFailures: 2, lastError: 'no answer' });
  });

  it('records a timeout, but not a cancel', async () => {
    const { saved, provider } = setup();
    const cancelled = new AbortController();
    cancelled.abort(new Error('the user left'));
    await expect(
      provider.search({ mediaType: 'film', kind: 'text', text: 'x' }, cancelled),
    ).rejects.toThrow();
    expect(saved).toEqual([]);

    const timedOut = new AbortController();
    timedOut.abort(new PluginError('unreachable', 'no answer within 60s'));
    await expect(
      provider.search({ mediaType: 'film', kind: 'text', text: 'x' }, timedOut),
    ).rejects.toThrow();
    expect(saved.at(-1)).toMatchObject({ lastError: 'no answer within 60s' });
  });

  it('hides what an unexpected error says', async () => {
    const { inner, saved, provider } = setup();
    inner.fail('search', new Error('at https://site.example/api?apikey=hunter2'));
    await expect(provider.search({ mediaType: 'film', kind: 'text', text: 'x' })).rejects.toThrow();
    expect(saved.at(-1)?.lastError).toBe('the indexer failed in an unexpected way');
  });
});
