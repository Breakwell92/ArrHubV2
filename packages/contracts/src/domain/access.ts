import { z } from 'zod';
import { HashSchema, IsoDateTimeSchema, NonEmptyStringSchema } from './common.js';
import { DeviceIdSchema, DeviceTokenIdSchema, MemberIdSchema } from './ids.js';

/**
 * What a person may do. A `member` browses and watches, and an `admin` does everything.
 */
export const MemberRoleSchema = z.enum(['member', 'admin']);
export type MemberRole = z.infer<typeof MemberRoleSchema>;

/** People sign in with it, so it is unique whatever its case. */
export const MemberNameSchema = z.string().trim().min(1).max(60);

/** Someone who may sign in. The password never leaves the database, not even as its hash. */
export const MemberSchema = z.strictObject({
  id: MemberIdSchema,
  name: MemberNameSchema,
  role: MemberRoleSchema,
  // Whether they may save files to their own device. An admin always may.
  canDownload: z.boolean(),
  // False until they use their first invite.
  joined: z.boolean(),
  createdAt: IsoDateTimeSchema,
});
export type Member = z.infer<typeof MemberSchema>;

export const DeviceSchema = z.strictObject({
  id: DeviceIdSchema,
  // Whose it is. A device without a person can't sign in.
  memberId: MemberIdSchema.optional(),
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
