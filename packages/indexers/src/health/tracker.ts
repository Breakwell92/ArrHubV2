import type { IndexerHealth, IndexerId } from '@arrhub/contracts';
import type { HealthStore } from '../manager/health.js';

/** How one indexer's recent searches and tests went. */
export interface IndexerStats {
  attempts: number;
  successes: number;
  failures: number;
  /** From 0 to 1. Undefined with no attempts. */
  successRate: number | undefined;
  /** Of the answers. Undefined with none. */
  averageResponseMs: number | undefined;
}

export type HealthListener = (after: IndexerHealth, before: IndexerHealth) => void;

/** How many of each indexer's latest outcomes the stats cover. */
export const statsWindow = 50;

/**
 * A `HealthStore` that also keeps each indexer's recent outcomes, for its success rate and average
 * response time, and tells listeners of each change. Every save from `HealthRecordingProvider` is
 * one outcome: a healthy one is an answer, a failing one a failure. The outcomes are kept in memory,
 * so they start again with the server.
 */
export class HealthTracker implements HealthStore {
  readonly #store: HealthStore;
  readonly #window: number;
  readonly #outcomes = new Map<IndexerId, { ok: boolean; responseMs?: number | undefined }[]>();
  readonly #listeners = new Set<HealthListener>();

  constructor(store: HealthStore, { window = statsWindow }: { window?: number } = {}) {
    this.#store = store;
    this.#window = Math.max(1, window);
  }

  getHealth(indexerId: IndexerId): IndexerHealth {
    return this.#store.getHealth(indexerId);
  }

  saveHealth(health: IndexerHealth): void {
    const before = this.#store.getHealth(health.indexerId);
    this.#store.saveHealth(health);
    const ok = health.status === 'healthy';
    const outcomes = this.#outcomes.get(health.indexerId) ?? [];
    outcomes.push({ ok, responseMs: ok ? health.responseMs : undefined });
    if (outcomes.length > this.#window) outcomes.splice(0, outcomes.length - this.#window);
    this.#outcomes.set(health.indexerId, outcomes);
    for (const listener of [...this.#listeners]) listener(health, before);
  }

  stats(indexerId: IndexerId): IndexerStats {
    const outcomes = this.#outcomes.get(indexerId) ?? [];
    const successes = outcomes.filter(({ ok }) => ok).length;
    const times = outcomes.flatMap(({ responseMs }) =>
      responseMs === undefined ? [] : [responseMs],
    );
    return {
      attempts: outcomes.length,
      successes,
      failures: outcomes.length - successes,
      successRate: outcomes.length === 0 ? undefined : successes / outcomes.length,
      averageResponseMs:
        times.length === 0
          ? undefined
          : Math.round(times.reduce((sum, ms) => sum + ms, 0) / times.length),
    };
  }

  /** Drops an indexer's outcomes, such as when it is deleted. */
  forget(indexerId: IndexerId): void {
    this.#outcomes.delete(indexerId);
  }

  /** Returns a function that stops listening. */
  onChange(listener: HealthListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}
