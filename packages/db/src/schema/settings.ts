import type { AiEndpointSettings, DownloadClientSettings } from '@arrhub/contracts';
import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';

// Settings without secrets, one JSON value per area.
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey().notNull(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  updatedAt: dateTime('updated_at').notNull(),
});

// There is one download client, so one row.
export const downloadClient = sqliteTable(
  'download_client',
  {
    id: integer('id').primaryKey().notNull(),
    baseUrl: text('base_url').notNull(),
    username: text('username'),
    // Secret: read only by DownloadClientRepository.getPassword.
    password: text('password'),
    vpnInterface: text('vpn_interface'),
    // Null, as for a client saved before this column, means false.
    inContainer: integer('in_container', { mode: 'boolean' }),
    categories: text('categories', { mode: 'json' })
      .$type<DownloadClientSettings['categories']>()
      .notNull()
      .default({}),
  },
  () => [check('download_client_single_row', sql`id = 1`)],
);

export const aiEndpoints = sqliteTable('ai_endpoints', {
  slot: text('slot').$type<'local' | 'frontier'>().primaryKey().notNull(),
  protocol: text('protocol').$type<AiEndpointSettings['protocol']>().notNull().default('openai'),
  baseUrl: text('base_url').notNull(),
  model: text('model').notNull(),
  // Secret: read only by AiSettingsRepository.getApiKey.
  apiKey: text('api_key'),
});
