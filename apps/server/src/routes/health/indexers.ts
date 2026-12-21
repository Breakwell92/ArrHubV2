import type { Indexer, IndexerHealth, IndexerHealthEntry } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { asPluginError, backedOffUntil, defaultBackoff } from '@arrhub/indexers';
import type { HealthTracker } from '@arrhub/indexers';
import { OrchestratorError } from '@arrhub/search';
import type { ActionHandler, AttentionList } from '@arrhub/search';
import type { FeatureContext } from '../../app/feature.js';

/** One indexer's health, with its stats when searches are being tracked. */
export const indexerEntry = (
  indexer: Indexer,
  health: IndexerHealth,
  tracker: HealthTracker | undefined,
  now: Date,
): IndexerHealthEntry => {
  const stats = tracker?.stats(indexer.id);
  const until = backedOffUntil(health, now, defaultBackoff);
  return {
    ...health,
    name: indexer.name,
    enabled: indexer.enabled,
    attempts: stats?.attempts ?? 0,
    ...(stats?.successRate !== undefined && { successRate: stats.successRate }),
    ...(stats?.averageResponseMs !== undefined && { averageResponseMs: stats.averageResponseMs }),
    ...(until && { backedOffUntil: until.toISOString() }),
  };
};

/**
 * Raises Needs attention once an indexer has failed often enough to be backed off, refreshing it on
 * each later failure, and resolves it when the indexer answers again.
 */
export const watchIndexerHealth =
  (database: Database, attention: () => AttentionList, now: () => Date) =>
  (after: IndexerHealth, before: IndexerHealth): void => {
    const list = attention();
    const until = backedOffUntil(after, now(), defaultBackoff);
    if (until) {
      const name = database.indexers.get(after.indexerId)?.name ?? 'An indexer';
      const times = String(after.consecutiveFailures);
      const error = after.lastError ? `: ${after.lastError}` : '';
      list.raise({
        kind: 'indexer_failing',
        indexerId: after.indexerId,
        message: `${name} has failed ${times} times in a row${error}. Searches skip it until ${until.toISOString()}. Search again tests it now.`,
        offers: [],
      });
      return;
    }
    if (after.status !== 'healthy' || before.status === 'healthy') return;
    for (const item of list.list({ resolved: false, kind: ['indexer_failing'] }).items) {
      if (item.indexerId === after.indexerId) list.resolve(item.id);
    }
  };

/**
 * "Search again" on a failing indexer tests it now. An answer ends its backoff, which resolves the
 * item; a failure keeps it open. An indexer that is gone or turned off has nothing to test.
 */
export const retryIndexer =
  ({ registry }: Pick<FeatureContext, 'registry'>): ActionHandler =>
  async ({ item, signal }) => {
    const provider = item.indexerId && registry.indexers.get(item.indexerId);
    if (!provider) return;
    try {
      await provider.test(signal ? { signal } : {});
    } catch (error) {
      throw new OrchestratorError(
        'conflict',
        `The indexer still fails: ${asPluginError(error).message}`,
      );
    }
  };
