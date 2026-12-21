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

/** When an indexer that keeps failing is skipped, and for how long. */
export interface BackoffPolicy {
  /** Failures in a row before searches skip it. */
  afterFailures: number;
  /** How long each further failure in a row skips it for. The last step repeats. */
  stepsMs: readonly number[];
}

const minute = 60_000;

/** Like Prowlarr's: from 5 minutes, doubling or so, up to a day. */
export const defaultBackoff: BackoffPolicy = {
  afterFailures: 3,
  stepsMs: [5, 15, 30, 60, 180, 360, 720, 1440].map((minutes) => minutes * minute),
};

/** How long an indexer with this many failures in a row is skipped for. 0 when it isn't. */
export function backoffMs(consecutiveFailures: number, policy: BackoffPolicy = defaultBackoff) {
  const step = consecutiveFailures - policy.afterFailures;
  if (step < 0 || policy.stepsMs.length === 0) return 0;
  return policy.stepsMs[Math.min(step, policy.stepsMs.length - 1)] ?? 0;
}

/** Until when searches skip the indexer, or undefined when they don't. */
export function backedOffUntil(
  health: IndexerHealth,
  now: Date,
  policy: BackoffPolicy = defaultBackoff,
): Date | undefined {
  if (health.status !== 'failing' || health.lastFailureAt === undefined) return undefined;
  const delay = backoffMs(health.consecutiveFailures, policy);
  if (delay === 0) return undefined;
  const until = new Date(Date.parse(health.lastFailureAt) + delay);
  return until > now ? until : undefined;
}

/** A search skipped because the indexer is backed off. Its health is left as it is. */
export class BackedOffError extends PluginError {
  constructor(readonly until: Date) {
    super('unreachable', `skipped after repeated failures, until ${until.toISOString()}`);
  }
}

/**
 * Skips searches of an indexer that keeps failing, until its backoff ends. Wrap the provider that
 * records health, so a skipped search isn't counted as another failure. A test still reaches the
 * indexer, and an answer ends the backoff. Fetching a release already found still works too.
 */
export class BackoffProvider implements IndexerProvider {
  readonly indexerId: IndexerId;

  constructor(
    readonly inner: IndexerProvider,
    private readonly health: { getHealth(indexerId: IndexerId): IndexerHealth },
    private readonly policy: BackoffPolicy = defaultBackoff,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.indexerId = inner.indexerId;
  }

  getCapabilities(options?: CallOptions): Promise<IndexerCapabilities> {
    return this.#unlessBackedOff(() => this.inner.getCapabilities(options));
  }

  search(query: IndexerQuery, options?: CallOptions): Promise<IndexerResult[]> {
    return this.#unlessBackedOff(() => this.inner.search(query, options));
  }

  test(options?: CallOptions): Promise<void> {
    return this.inner.test(options);
  }

  fetchDetails(detailsUrl: string, options?: CallOptions): Promise<string> {
    return this.inner.fetchDetails(detailsUrl, options);
  }

  fetchTorrent(downloadUrl: string, options?: CallOptions): Promise<TorrentSource> {
    return this.inner.fetchTorrent(downloadUrl, options);
  }

  async #unlessBackedOff<T>(call: () => Promise<T>): Promise<T> {
    const until = backedOffUntil(this.health.getHealth(this.indexerId), this.now(), this.policy);
    if (until) throw new BackedOffError(until);
    return call();
  }
}
