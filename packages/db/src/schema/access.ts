import type { DeviceId, DeviceTokenId, MemberId, MemberRole } from '@arrhub/contracts';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { dateTime, hexHash } from './columns.js';

/** The people who may sign in. */
export const members = sqliteTable(
  'members',
  {
    id: text('id').$type<MemberId>().primaryKey().notNull(),
    name: text('name').notNull(),
    // The name in lower case, so that two people can't differ only by case.
    nameKey: text('name_key').notNull(),
    role: text('role').$type<MemberRole>().notNull(),
    canDownload: integer('can_download', { mode: 'boolean' }).notNull(),
    // How the password was hashed, its salt and the result. Never leaves this package but to check one.
    passwordHash: text('password_hash'),
    createdAt: dateTime('created_at').notNull(),
  },
  (table) => [uniqueIndex('members_name_unique').on(table.nameKey)],
);

/** An invite that hasn't been used. A person has one at most, and using it deletes it. */
export const invites = sqliteTable(
  'invites',
  {
    memberId: text('member_id')
      .$type<MemberId>()
      .primaryKey()
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    secretHash: hexHash('secret_hash').notNull(),
    expiresAt: dateTime('expires_at').notNull(),
    createdAt: dateTime('created_at').notNull(),
  },
  (table) => [uniqueIndex('invites_secret_unique').on(table.secretHash)],
);

export const devices = sqliteTable('devices', {
  id: text('id').$type<DeviceId>().primaryKey().notNull(),
  memberId: text('member_id')
    .$type<MemberId>()
    .references(() => members.id, { onDelete: 'cascade' }),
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
