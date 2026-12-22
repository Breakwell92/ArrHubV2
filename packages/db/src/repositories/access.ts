import { DeviceSchema, DeviceTokenSchema } from '@arrhub/contracts';
import type { Device, DeviceId, DeviceToken, DeviceTokenId, Hash } from '@arrhub/contracts';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Context } from '../context.js';
import { devices, deviceTokens } from '../schema/access.js';
import { fromRow, toRow } from './rows.js';

export type NewDevice = Pick<Device, 'memberId' | 'name' | 'platform'>;
export type NewDeviceToken = Pick<DeviceToken, 'deviceId' | 'tokenHash' | 'expiresAt'>;

/** Paired devices and their tokens. Only token hashes are ever stored. */
export class DeviceRepository {
  constructor(private readonly context: Context) {}

  create(input: NewDevice): Device {
    const device = DeviceSchema.parse({
      ...input,
      id: this.context.newId(),
      revoked: false,
      createdAt: this.context.now(),
    });
    this.context.db.insert(devices).values(toRow(devices, device)).run();
    return device;
  }

  get(id: DeviceId): Device | undefined {
    const row = this.context.db.select().from(devices).where(eq(devices.id, id)).get();
    return row && fromRow(DeviceSchema, row);
  }

  /** Newest first, revoked ones included. */
  list(): Device[] {
    return this.context.db
      .select()
      .from(devices)
      .orderBy(desc(devices.createdAt), sql`rowid desc`)
      .all()
      .map((row) => fromRow(DeviceSchema, row));
  }

  /** Revokes the device and every token it holds. */
  revoke(id: DeviceId): Device | undefined {
    this.context.db.transaction((tx) => {
      tx.update(devices).set({ revoked: true }).where(eq(devices.id, id)).run();
      tx.update(deviceTokens)
        .set({ revokedAt: this.context.now() })
        .where(and(eq(deviceTokens.deviceId, id), isNull(deviceTokens.revokedAt)))
        .run();
    });
    return this.get(id);
  }

  createToken(input: NewDeviceToken): DeviceToken {
    const token = DeviceTokenSchema.parse({
      ...input,
      id: this.context.newId(),
      createdAt: this.context.now(),
    });
    const row = this.context.db
      .insert(deviceTokens)
      .values(toRow(deviceTokens, token))
      .returning()
      .get();
    return fromRow(DeviceTokenSchema, row);
  }

  /** Expired and revoked tokens come back too: check expiresAt and revokedAt. */
  findToken(tokenHash: Hash): DeviceToken | undefined {
    const row = this.context.db
      .select()
      .from(deviceTokens)
      .where(eq(deviceTokens.tokenHash, tokenHash))
      .get();
    return row && fromRow(DeviceTokenSchema, row);
  }

  /** Records that a token was used now, and so that its device was seen. */
  touchToken(id: DeviceTokenId): void {
    const now = this.context.now();
    this.context.db.transaction((tx) => {
      const [token] = tx
        .update(deviceTokens)
        .set({ lastUsedAt: now })
        .where(eq(deviceTokens.id, id))
        .returning({ deviceId: deviceTokens.deviceId })
        .all();
      if (token) {
        tx.update(devices).set({ lastSeenAt: now }).where(eq(devices.id, token.deviceId)).run();
      }
    });
  }
}
