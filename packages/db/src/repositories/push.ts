import { PushAlertSchema, PushSubscriptionSchema } from '@arrhub/contracts';
import type { DeviceId, PushAlert, PushSubscriptionInput } from '@arrhub/contracts';
import { eq, getColumns, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Context } from '../context.js';
import { devices } from '../schema/access.js';
import { pushSubscriptions } from '../schema/push.js';

/** A browser that gets notifications, and which. */
export interface StoredPushSubscription extends PushSubscriptionInput {
  /** The signed-in device it belongs to. */
  deviceId?: DeviceId;
  alerts: PushAlert[];
}

type Row = typeof pushSubscriptions.$inferSelect;

const fromStored = ({ endpoint, p256dh, auth, deviceId, alerts }: Row): StoredPushSubscription => ({
  ...PushSubscriptionSchema.parse({ endpoint, keys: { p256dh, auth } }),
  ...(deviceId !== null && { deviceId }),
  alerts: z.array(PushAlertSchema).parse(alerts),
});

/** Browsers that turned on notifications, by the address their push service gave them. */
export class PushSubscriptionRepository {
  constructor(private readonly context: Context) {}

  get(endpoint: string): StoredPushSubscription | undefined {
    const row = this.context.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.endpoint, endpoint))
      .get();
    return row && fromStored(row);
  }

  /** Adds a browser, or replaces what is known about it. */
  save({ endpoint, keys, deviceId, alerts }: StoredPushSubscription): void {
    const now = this.context.now();
    const row = { ...keys, deviceId: deviceId ?? null, alerts, updatedAt: now };
    this.context.db
      .insert(pushSubscriptions)
      .values({ ...row, endpoint, createdAt: now })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: row })
      .run();
  }

  /** Those that want this alert. A revoked device's are left out. */
  listFor(alert: PushAlert): StoredPushSubscription[] {
    return this.context.db
      .select(getColumns(pushSubscriptions))
      .from(pushSubscriptions)
      .leftJoin(devices, eq(devices.id, pushSubscriptions.deviceId))
      .where(or(isNull(pushSubscriptions.deviceId), eq(devices.revoked, false)))
      .orderBy(pushSubscriptions.createdAt)
      .all()
      .map(fromStored)
      .filter(({ alerts }) => alerts.includes(alert));
  }

  delete(endpoint: string): void {
    this.context.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)).run();
  }

  deleteAll(): void {
    this.context.db.delete(pushSubscriptions).run();
  }
}
