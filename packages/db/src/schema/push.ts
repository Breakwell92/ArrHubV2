import type { DeviceId, PushAlert } from '@arrhub/contracts';
import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';
import { devices } from './access.js';

/**
 * The browsers that get notifications. Nobody can send to one without the server's private key,
 * which push services check, so these are not secrets on their own.
 */
export const pushSubscriptions = sqliteTable(
  'push_subscriptions',
  {
    endpoint: text('endpoint').primaryKey().notNull(),
    // Null for a browser that never signed in, on a server without sign-in.
    deviceId: text('device_id')
      .$type<DeviceId>()
      .references(() => devices.id, { onDelete: 'cascade' }),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    alerts: text('alerts', { mode: 'json' }).$type<PushAlert[]>().notNull(),
    createdAt: dateTime('created_at').notNull(),
    updatedAt: dateTime('updated_at').notNull(),
  },
  (table) => [index('push_subscriptions_device_idx').on(table.deviceId)],
);
