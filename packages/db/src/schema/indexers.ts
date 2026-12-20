import type { Indexer, IndexerHealth, IndexerId } from '@arrhub/contracts';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';

export const indexers = sqliteTable('indexers', {
  id: text('id').$type<IndexerId>().primaryKey().notNull(),
  name: text('name').notNull(),
  kind: text('kind').$type<Indexer['kind']>().notNull(),
  definitionId: text('definition_id'),
  baseUrl: text('base_url').notNull(),
  // Secret: read only by IndexerRepository.getApiKey.
  apiKey: text('api_key'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull(),
  priority: integer('priority').notNull(),
  minSeeders: integer('min_seeders').notNull(),
  useFlareSolverr: integer('use_flaresolverr', { mode: 'boolean' }).notNull(),
  createdAt: dateTime('created_at').notNull(),
  updatedAt: dateTime('updated_at').notNull(),
});

export const indexerHealth = sqliteTable('indexer_health', {
  indexerId: text('indexer_id')
    .$type<IndexerId>()
    .primaryKey()
    .notNull()
    .references(() => indexers.id, { onDelete: 'cascade' }),
  status: text('status').$type<IndexerHealth['status']>().notNull(),
  consecutiveFailures: integer('consecutive_failures').notNull(),
  lastSuccessAt: dateTime('last_success_at'),
  lastFailureAt: dateTime('last_failure_at'),
  lastError: text('last_error'),
  responseMs: integer('response_ms'),
});
