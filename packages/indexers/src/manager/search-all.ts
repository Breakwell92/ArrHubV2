import {
  PluginError,
  type CallOptions,
  type IndexerCapabilities,
  type IndexerId,
  type IndexerProvider,
  type IndexerQuery,
  type IndexerResult,
} from '@arrhub/contracts';

export interface IndexerSearchError {
  indexerId: IndexerId;
  error: PluginError;
}

/** How one indexer's part of a search ended. */
export type IndexerOutcome =
  | { indexerId: IndexerId; status: 'done'; resultCount: number }
  | { indexerId: IndexerId; status: 'skipped' }
  | { indexerId: IndexerId; status: 'failed'; error: PluginError };

export interface SearchAllOptions extends CallOptions {
  /** How long each indexer has, from its first request to its last. 60 seconds by default. */
  timeoutMs?: number | undefined;
  /** Called as each indexer finishes, for a search that fills in as they answer. */
  onOutcome?: ((outcome: IndexerOutcome) => void) | undefined;
}

export interface SearchAllResult {
  /** De-duplicated, in the order of the providers given. */
  results: IndexerResult[];
  /** The indexers that were asked, in the order given. */
  searched: IndexerId[];
  errors: IndexerSearchError[];
}

export const defaultSearchTimeoutMs = 60_000;

/**
 * Whether any of the indexer's categories is for the query's media type and platform, or is one of
 * the categories it names.
 */
export const supports = (capabilities: IndexerCapabilities, query: IndexerQuery): boolean =>
  capabilities.categories.some(({ id, mediaTypes, platforms }) =>
    query.categories !== undefined
      ? query.categories.includes(id)
      : mediaTypes.includes(query.mediaType) &&
        (query.platform === undefined || platforms.includes(query.platform)),
  );

/** Any failure as a `PluginError`, whose message is safe to show. */
export const asPluginError = (error: unknown): PluginError =>
  error instanceof PluginError
    ? error
    : new PluginError('bad_response', 'the indexer failed in an unexpected way', { cause: error });

/** Rejects with the signal's reason once it aborts, even if `promise` never settles. */
export const untilAborted = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const abort = () => {
      reject(signal.reason as Error);
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', abort);
    });
  });

/**
 * Searches every provider that supports the query, all at once, each with its own timeout. A
 * failing indexer adds an error and leaves the others' results. A cancelled search cancels every
 * call and rejects with the signal's reason.
 */
export async function searchAll(
  providers: readonly IndexerProvider[],
  query: IndexerQuery,
  { signal, timeoutMs = defaultSearchTimeoutMs, onOutcome }: SearchAllOptions = {},
): Promise<SearchAllResult> {
  signal?.throwIfAborted();
  const outcomes = await Promise.all(
    providers.map(async (provider): Promise<IndexerOutcome & { results?: IndexerResult[] }> => {
      const { indexerId } = provider;
      const controller = new AbortController();
      const cancel = () => {
        controller.abort(signal?.reason);
      };
      signal?.addEventListener('abort', cancel, { once: true });
      const seconds = Math.round(timeoutMs / 1000);
      const timer = setTimeout(() => {
        controller.abort(new PluginError('unreachable', `no answer within ${String(seconds)}s`));
      }, timeoutMs);
      const options = { signal: controller.signal };
      let outcome: IndexerOutcome & { results?: IndexerResult[] };
      try {
        const work = (async () => {
          if (!supports(await provider.getCapabilities(options), query)) return undefined;
          return provider.search(query, options);
        })();
        const results = await untilAborted(work, controller.signal);
        outcome = results
          ? { indexerId, status: 'done', resultCount: results.length, results }
          : { indexerId, status: 'skipped' };
      } catch (error) {
        outcome = { indexerId, status: 'failed', error: asPluginError(error) };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
      }
      if (!signal?.aborted) onOutcome?.(withoutResults(outcome));
      return outcome;
    }),
  );
  signal?.throwIfAborted();
  return {
    results: dedupe(outcomes.flatMap((outcome) => outcome.results ?? [])),
    searched: outcomes.filter(({ status }) => status !== 'skipped').map((o) => o.indexerId),
    errors: outcomes.flatMap((outcome) =>
      outcome.status === 'failed' ? [{ indexerId: outcome.indexerId, error: outcome.error }] : [],
    ),
  };
}

const withoutResults = (outcome: IndexerOutcome & { results?: unknown }): IndexerOutcome => {
  const copy = { ...outcome };
  delete copy.results;
  return copy;
};

/** Keeps the first of each torrent: the same info hash, or without one, the same download link. */
export function dedupe(results: readonly IndexerResult[]): IndexerResult[] {
  const seen = new Set<string>();
  return results.filter((result) => {
    const key = result.infoHash
      ? `hash:${result.infoHash.toLowerCase()}`
      : `link:${result.downloadUrl}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
