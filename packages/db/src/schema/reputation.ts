import type { Reputation } from '@arrhub/contracts';
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';

export const reputation = sqliteTable(
  'reputation',
  {
    kind: text('kind').$type<Reputation['kind']>().notNull(),
    key: text('key').notNull(),
    correct: integer('correct').notNull(),
    wrong: integer('wrong').notNull(),
    updatedAt: dateTime('updated_at').notNull(),
  },
  (table) => [primaryKey({ name: 'reputation_pk', columns: [table.kind, table.key] })],
);
