import type { Indexer, IndexerId, IndexerProvider, IndexerQuery } from '@arrhub/contracts';
import { CardigannIndexer } from '../cardigann/cardigann.js';
import type { CardigannDefinition } from '../cardigann/definition.js';
import { DefinitionError } from '../cardigann/errors.js';
import { BackoffProvider, type BackoffPolicy } from '../health/backoff.js';
import { TorznabIndexer } from '../torznab/torznab.js';
import { HealthRecordingProvider, type HealthStore } from './health.js';
import { searchAll, type SearchAllOptions, type SearchAllResult } from './search-all.js';

/** What the provider for a stored indexer is made from. */
export type ProviderSettings = Pick<Indexer, 'id' | 'kind' | 'definitionId' | 'baseUrl'> & {
  apiKey?: string | undefined;
  useFlareSolverr?: boolean | undefined;
};

/** A stored indexer with its secret, which only the server reads. */
export interface StoredIndexer {
  indexer: Indexer;
  apiKey?: string | undefined;
}

export type CreateProvider = (settings: ProviderSettings) => IndexerProvider;

/**
 * Builds the provider for an indexer. Throws a `DefinitionError` when it can't be built. An
 * indexer set to use FlareSolverr reads its address from `flareSolverrUrl`.
 */
export function createIndexerProvider(
  settings: ProviderSettings,
  definitions: ReadonlyMap<string, CardigannDefinition>,
  flareSolverrUrl?: () => string | undefined,
): IndexerProvider {
  const { id: indexerId, kind, definitionId, baseUrl, apiKey, useFlareSolverr } = settings;
  const solver = useFlareSolverr ? (flareSolverrUrl ?? (() => undefined)) : undefined;
  if (kind === 'torznab') {
    return new TorznabIndexer({ indexerId, baseUrl, apiKey, flareSolverrUrl: solver });
  }
  const definition = definitionId === undefined ? undefined : definitions.get(definitionId);
  if (!definition)
    throw new DefinitionError(`there is no bundled definition ${definitionId ?? ''}`);
  return new CardigannIndexer({
    indexerId,
    definition,
    baseUrl,
    flareSolverrUrl: solver,
  });
}

export interface IndexerManagerOptions {
  definitions: ReadonlyMap<string, CardigannDefinition>;
  /** Where each search's and test's health goes. Left out, none is kept. */
  health?: HealthStore | undefined;
  /**
   * With `health`, searches skip an indexer that keeps failing until its backoff ends. Left out,
   * every search reaches every indexer.
   */
  backoff?: BackoffPolicy | undefined;
  /** For tests. `createIndexerProvider` by default. */
  createProvider?: CreateProvider | undefined;
  /** Each indexer's share of `searchAll`. 60 seconds by default. */
  timeoutMs?: number | undefined;
  /** Where FlareSolverr is, read at search time, for indexers set to use it. */
  flareSolverrUrl?: (() => string | undefined) | undefined;
}

interface Entry {
  indexer: Indexer;
  fingerprint: string;
  provider: IndexerProvider;
}

/**
 * The providers of the enabled indexers, kept between searches so each keeps its own rate limit.
 * Call `sync` whenever the stored indexers change.
 */
export class IndexerManager {
  readonly #entries = new Map<IndexerId, Entry>();
  readonly #create: CreateProvider;
  readonly #health: HealthStore | undefined;
  readonly #backoff: BackoffPolicy | undefined;
  readonly #timeoutMs: number | undefined;

  constructor({
    definitions,
    health,
    backoff,
    createProvider,
    timeoutMs,
    flareSolverrUrl,
  }: IndexerManagerOptions) {
    this.#create =
      createProvider ??
      ((settings) => createIndexerProvider(settings, definitions, flareSolverrUrl));
    this.#health = health;
    this.#backoff = backoff;
    this.#timeoutMs = timeoutMs;
  }

  /**
   * Keeps the provider of each enabled indexer whose address, key, kind and use of FlareSolverr
   * are unchanged, and builds the rest. Returns the indexers whose provider could not be built,
   * which are left out.
   */
  sync(stored: readonly StoredIndexer[]): { indexerId: IndexerId; error: unknown }[] {
    const failed: { indexerId: IndexerId; error: unknown }[] = [];
    const wanted = new Set<IndexerId>();
    for (const { indexer, apiKey } of stored) {
      if (!indexer.enabled) continue;
      wanted.add(indexer.id);
      const settings = { ...pickSettings(indexer), apiKey };
      // Kept in memory only, never shown.
      const fingerprint = JSON.stringify(settings);
      const current = this.#entries.get(indexer.id);
      if (current?.fingerprint === fingerprint) {
        current.indexer = indexer;
        continue;
      }
      try {
        this.#entries.set(indexer.id, { indexer, fingerprint, provider: this.#wrap(settings) });
      } catch (error) {
        this.#entries.delete(indexer.id);
        failed.push({ indexerId: indexer.id, error });
      }
    }
    for (const id of this.#entries.keys()) if (!wanted.has(id)) this.#entries.delete(id);
    return failed;
  }

  /** The enabled indexers' providers, lowest priority number first. */
  providers(): IndexerProvider[] {
    return [...this.#entries.values()]
      .sort(
        (a, b) =>
          a.indexer.priority - b.indexer.priority ||
          a.indexer.name.localeCompare(b.indexer.name, undefined, { sensitivity: 'base' }),
      )
      .map(({ provider }) => provider);
  }

  get(indexerId: IndexerId): IndexerProvider | undefined {
    return this.#entries.get(indexerId)?.provider;
  }

  /** Builds a provider that keeps no health, to test settings before they are saved. */
  build(settings: ProviderSettings): IndexerProvider {
    return this.#create(settings);
  }

  /** Searches every enabled indexer at once. See `searchAll`. */
  searchAll(query: IndexerQuery, options: SearchAllOptions = {}): Promise<SearchAllResult> {
    return searchAll(this.providers(), query, { timeoutMs: this.#timeoutMs, ...options });
  }

  #wrap(settings: ProviderSettings): IndexerProvider {
    const provider = this.#create(settings);
    if (!this.#health) return provider;
    const recorded = new HealthRecordingProvider(provider, this.#health);
    // Outside the recording, so a skipped search isn't another failure.
    return this.#backoff ? new BackoffProvider(recorded, this.#health, this.#backoff) : recorded;
  }
}

const pickSettings = ({ id, kind, definitionId, baseUrl, useFlareSolverr }: Indexer) => ({
  id,
  kind,
  definitionId,
  baseUrl,
  useFlareSolverr,
});
