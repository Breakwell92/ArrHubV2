import { z } from 'zod';
import { HashSchema, IsoDateTimeSchema, NonEmptyStringSchema } from './common.js';
import { DeviceIdSchema, DeviceTokenIdSchema } from './ids.js';

export const DeviceSchema = z.strictObject({
  id: DeviceIdSchema,
  name: NonEmptyStringSchema,
  platform: NonEmptyStringSchema.optional(),
  lastSeenAt: IsoDateTimeSchema.optional(),
  revoked: z.boolean(),
  createdAt: IsoDateTimeSchema,
});
export type Device = z.infer<typeof DeviceSchema>;

export const DeviceTokenSchema = z.strictObject({
  id: DeviceTokenIdSchema,
  deviceId: DeviceIdSchema,
  tokenHash: HashSchema,
  createdAt: IsoDateTimeSchema,
  expiresAt: IsoDateTimeSchema.optional(),
  lastUsedAt: IsoDateTimeSchema.optional(),
  revokedAt: IsoDateTimeSchema.optional(),
});
export type DeviceToken = z.infer<typeof DeviceTokenSchema>;
