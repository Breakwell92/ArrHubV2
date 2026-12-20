import type { IsoDateTime } from '@arrhub/contracts';
import { index, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';

// Answers from outside services, kept until they expire. Losing them costs only a fetch.
export const cache = sqliteTable(
  'cache',
  {
    // Who owns the entry, such as `tmdb` or `images`.
    namespace: text('namespace').notNull(),
    key: text('key').notNull(),
    value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
    expiresAt: dateTime('expires_at').$type<IsoDateTime>().notNull(),
  },
  (table) => [
    primaryKey({ name: 'cache_pk', columns: [table.namespace, table.key] }),
    index('cache_expires_at_idx').on(table.expiresAt),
  ],
);
