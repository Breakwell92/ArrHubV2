import type { DeviceId, DeviceTokenId } from '@arrhub/contracts';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { dateTime, hexHash } from './columns.js';

export const devices = sqliteTable('devices', {
  id: text('id').$type<DeviceId>().primaryKey().notNull(),
  name: text('name').notNull(),
  platform: text('platform'),
  lastSeenAt: dateTime('last_seen_at'),
  revoked: integer('revoked', { mode: 'boolean' }).notNull(),
  createdAt: dateTime('created_at').notNull(),
});

export const deviceTokens = sqliteTable(
  'device_tokens',
  {
    id: text('id').$type<DeviceTokenId>().primaryKey().notNull(),
    deviceId: text('device_id')
      .$type<DeviceId>()
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    tokenHash: hexHash('token_hash').notNull(),
    createdAt: dateTime('created_at').notNull(),
    expiresAt: dateTime('expires_at'),
    lastUsedAt: dateTime('last_used_at'),
    revokedAt: dateTime('revoked_at'),
  },
  (table) => [
    uniqueIndex('device_tokens_hash_unique').on(table.tokenHash),
    index('device_tokens_device_idx').on(table.deviceId),
  ],
);
