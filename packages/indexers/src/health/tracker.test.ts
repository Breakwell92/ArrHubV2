import { IndexerIdSchema, type IndexerHealth, type IndexerId } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import type { HealthStore } from '../manager/health.js';
import { HealthTracker } from './tracker.js';

const one = IndexerIdSchema.parse('00000000-0000-4000-8000-000000000001');
const two = IndexerIdSchema.parse('00000000-0000-4000-8000-000000000002');

const memoryStore = (): HealthStore => {
  const saved = new Map<IndexerId, IndexerHealth>();
  return {
    getHealth: (id) =>
      saved.get(id) ?? { indexerId: id, status: 'unknown', consecutiveFailures: 0 },
    saveHealth: (health) => saved.set(health.indexerId, health),
  };
};

const answered = (indexerId: IndexerId, responseMs: number): IndexerHealth => ({
  indexerId,
  status: 'healthy',
  consecutiveFailures: 0,
  responseMs,
});
const failed = (indexerId: IndexerId, consecutiveFailures: number): IndexerHealth => ({
  indexerId,
  status: 'failing',
  consecutiveFailures,
  lastError: 'no answer',
});

describe('HealthTracker', () => {
  it('keeps each indexer success rate and average response time', () => {
    const tracker = new HealthTracker(memoryStore());
    expect(tracker.stats(one)).toEqual({
      attempts: 0,
      successes: 0,
      failures: 0,
      successRate: undefined,
      averageResponseMs: undefined,
    });
    tracker.saveHealth(answered(one, 100));
    tracker.saveHealth(failed(one, 1));
    tracker.saveHealth(answered(one, 301));
    tracker.saveHealth(answered(two, 50));
    expect(tracker.stats(one)).toEqual({
      attempts: 3,
      successes: 2,
      failures: 1,
      successRate: 2 / 3,
      averageResponseMs: 201,
    });
    expect(tracker.stats(two)).toMatchObject({ attempts: 1, successRate: 1 });
    expect(tracker.getHealth(one)).toMatchObject({ status: 'healthy', responseMs: 301 });
  });

  it('covers only the latest outcomes', () => {
    const tracker = new HealthTracker(memoryStore(), { window: 2 });
    tracker.saveHealth(failed(one, 1));
    tracker.saveHealth(answered(one, 10));
    tracker.saveHealth(answered(one, 20));
    expect(tracker.stats(one)).toMatchObject({ attempts: 2, successRate: 1 });
    tracker.forget(one);
    expect(tracker.stats(one).attempts).toBe(0);
  });

  it('tells listeners of each change, with the health before it', () => {
    const tracker = new HealthTracker(memoryStore());
    const seen: [IndexerHealth['status'], IndexerHealth['status']][] = [];
    const stop = tracker.onChange((after, before) => seen.push([before.status, after.status]));
    tracker.saveHealth(failed(one, 1));
    tracker.saveHealth(answered(one, 10));
    stop();
    tracker.saveHealth(failed(one, 1));
    expect(seen).toEqual([
      ['unknown', 'failing'],
      ['failing', 'healthy'],
    ]);
  });
});
