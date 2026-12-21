import type { Reputation } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { LanguageReputation } from '@arrhub/language';

const instances = new WeakMap<Database, LanguageReputation>();

/**
 * The server's one language reputation, shared by stage 1, the rule score, the post-download check
 * and the settings table, so a recorded outcome is seen by all of them at once.
 */
export const reputationOf = (database: Database): LanguageReputation => {
  const existing = instances.get(database);
  if (existing) return existing;
  const reputation = new LanguageReputation({ store: database.reputation });
  instances.set(database, reputation);
  return reputation;
};

type SortField = 'key' | 'correct' | 'wrong' | 'updatedAt';

/** The reputation table's query: kinds to keep, a sort and a page. */
export interface ReputationQuery {
  page: number;
  pageSize: number;
  sort: SortField | `-${SortField}`;
  kind?: Reputation['kind'][] | undefined;
}

/** Filters, sorts and cuts out one page. Ties keep the store's order: kind, key, then claim. */
export const reputationPage = (entries: readonly Reputation[], query: ReputationQuery) => {
  const { page, pageSize, sort, kind } = query;
  const direction = sort.startsWith('-') ? -1 : 1;
  const field = sort.replace(/^-/, '') as SortField;
  const valueOf = (entry: Reputation) =>
    field === 'key'
      ? entry.key.toLowerCase()
      : field === 'updatedAt'
        ? entry.updatedAt
        : entry[field];
  const kept = entries.filter((entry) => kind === undefined || kind.includes(entry.kind));
  const sorted = kept.toSorted((left, right) => {
    const a = valueOf(left);
    const b = valueOf(right);
    return a === b ? 0 : (a < b ? -1 : 1) * direction;
  });
  return { items: sorted.slice((page - 1) * pageSize, page * pageSize), total: kept.length };
};
