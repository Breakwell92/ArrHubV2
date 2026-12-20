import {
  PluginError,
  type CallOptions,
  type IndexerCapabilities,
  type IndexerHealth,
  type IndexerId,
  type IndexerProvider,
  type IndexerQuery,
  type IndexerResult,
  type TorrentSource,
} from '@arrhub/contracts';
import { asPluginError } from './search-all.js';

/** Where health is kept. `IndexerRepository` from `@arrhub/db` fits. */
export interface HealthStore {
  getHealth(indexerId: IndexerId): IndexerHealth;
  saveHealth(health: IndexerHealth): void;
}

export type HealthOutcome = { ok: true; responseMs: number } | { ok: false; message: string };

/** The health after one more answer, or one more failure. */
export function nextHealth(
  current: IndexerHealth,
  outcome: HealthOutcome,
  now: string,
): IndexerHealth {
  if (outcome.ok) {
    return {
      indexerId: current.indexerId,
      status: 'healthy',
      consecutiveFailures: 0,
      lastSuccessAt: now,
      ...(current.lastFailureAt && { lastFailureAt: current.lastFailureAt }),
      responseMs: Math.max(0, Math.round(outcome.responseMs)),
    };
  }
  return {
    ...current,
    status: 'failing',
    consecutiveFailures: current.consecutiveFailures + 1,
    lastFailureAt: now,
    lastError: outcome.message,
  };
}

/**
 * Records the health of every search and test through `provider`: the time of each answer, and
 * each failure. A failure to read capabilities counts too. A call the caller cancelled doesn't.
 */
export class HealthRecordingProvider implements IndexerProvider {
  readonly indexerId: IndexerId;

  constructor(
    readonly inner: IndexerProvider,
    private readonly store: HealthStore,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.indexerId = inner.indexerId;
  }

  async getCapabilities(options?: CallOptions): Promise<IndexerCapabilities> {
    try {
      return await this.inner.getCapabilities(options);
    } catch (error) {
      this.#failed(error, options);
      throw error;
    }
  }

  search(query: IndexerQuery, options?: CallOptions): Promise<IndexerResult[]> {
    return this.#timed(() => this.inner.search(query, options), options);
  }

  test(options?: CallOptions): Promise<void> {
    return this.#timed(() => this.inner.test(options), options);
  }

  fetchDetails(detailsUrl: string, options?: CallOptions): Promise<string> {
    return this.inner.fetchDetails(detailsUrl, options);
  }

  fetchTorrent(downloadUrl: string, options?: CallOptions): Promise<TorrentSource> {
    return this.inner.fetchTorrent(downloadUrl, options);
  }

  async #timed<T>(call: () => Promise<T>, options: CallOptions | undefined): Promise<T> {
    const started = performance.now();
    try {
      const result = await call();
      this.#record({ ok: true, responseMs: performance.now() - started });
      return result;
    } catch (error) {
      this.#failed(error, options);
      throw error;
    }
  }

  #failed(error: unknown, options: CallOptions | undefined): void {
    // A timeout aborts with a PluginError, which counts. The caller's own cancel doesn't.
    const cancelled = options?.signal?.aborted && error === options.signal.reason;
    if (cancelled && !(error instanceof PluginError)) return;
    this.#record({ ok: false, message: asPluginError(error).message });
  }

  #record(outcome: HealthOutcome): void {
    const current = this.store.getHealth(this.indexerId);
    this.store.saveHealth(nextHealth(current, outcome, this.now().toISOString()));
  }
}
