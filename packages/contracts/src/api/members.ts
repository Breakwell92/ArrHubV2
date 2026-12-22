import { z } from 'zod';
import {
  DeviceIdSchema,
  DeviceSchema,
  IsoDateTimeSchema,
  MemberIdSchema,
  MemberNameSchema,
  MemberRoleSchema,
  MemberSchema,
  NonEmptyStringSchema,
  UrlSchema,
} from '../domain/index.js';
import { listQuery, pageOf } from './common.js';
import { defineRoute } from './route.js';

/** Where the server can be reached: at home, from anywhere over Tailscale, and by the family. */
export const ServerAddressesSchema = z.strictObject({
  lan: UrlSchema,
  tailscale: UrlSchema.optional(),
  // The public https address of the family entrance, which invites point at.
  family: UrlSchema.optional(),
});
export type ServerAddresses = z.infer<typeof ServerAddressesSchema>;

/** Long rather than fiddly: length is what makes a password hard to guess. */
export const PasswordSchema = z.string().min(10).max(200);

export const InviteLifetimeSchema = z.enum(['10_minutes', '1_day']);
export type InviteLifetime = z.infer<typeof InviteLifetimeSchema>;

/**
 * The only time the secret is sent. The server keeps just its hash. The app shows it as a QR code
 * or link to `/join#<secret>`: what follows a # is never sent to a server, so no log holds it.
 */
export const InviteSchema = z.strictObject({
  secret: NonEmptyStringSchema,
  // Where the link should open. Absent until an address is saved in the settings.
  address: UrlSchema.optional(),
  expiresAt: IsoDateTimeSchema,
});
export type Invite = z.infer<typeof InviteSchema>;

const newMember = MemberSchema.pick({ role: true, canDownload: true }).extend({
  name: MemberNameSchema,
});
const memberParams = z.strictObject({ memberId: MemberIdSchema });

export const memberRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/members',
    summary: 'List the people who may sign in',
    auth: 'device',
    responses: { 200: z.strictObject({ items: z.array(MemberSchema) }) },
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/members',
    summary: 'Add a person. They can sign in once they have used an invite',
    auth: 'device',
    body: newMember,
    responses: { 201: MemberSchema },
    errors: [409],
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/members/:memberId',
    summary: "Change a person's name or what they may do, from their next request on",
    auth: 'device',
    params: memberParams,
    body: newMember.partial(),
    responses: { 200: MemberSchema },
    errors: [404, 409],
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/members/:memberId',
    summary: 'Remove a person, their devices and their invites',
    auth: 'device',
    params: memberParams,
    responses: { 204: null },
    errors: [404],
  }),
  invite: defineRoute({
    method: 'POST',
    path: '/api/members/:memberId/invites',
    summary: 'Make an invite that works once. Any earlier one stops working',
    auth: 'device',
    params: memberParams,
    body: z.strictObject({ lifetime: InviteLifetimeSchema }),
    responses: { 201: InviteSchema },
    errors: [404],
  }),
};

/** What the browser says about itself, for the list of devices. */
const device = DeviceSchema.pick({ name: true, platform: true });

/** Who is signed in, and so which screens to show. The server checks every request by itself. */
export const SessionSchema = z.strictObject({
  // Absent for whoever uses a server at home without signing in, or signs in with the admin token.
  member: MemberSchema.optional(),
  role: MemberRoleSchema,
  canDownload: z.boolean(),
});
export type Session = z.infer<typeof SessionSchema>;

// Signing in sets a cookie that scripts can't read, so the answers hold no token.
export const sessionRoutes = {
  get: defineRoute({
    method: 'GET',
    path: '/api/session',
    summary: 'Get who is signed in, and what they may do',
    auth: 'device',
    access: 'requester',
    responses: { 200: SessionSchema },
  }),
  signIn: defineRoute({
    method: 'POST',
    path: '/api/session',
    summary: 'Sign in with a name and password',
    auth: 'none',
    access: 'anyone',
    body: z.strictObject({ name: MemberNameSchema, password: z.string().max(200), device }),
    responses: { 201: SessionSchema },
    errors: [401, 429],
  }),
  signOut: defineRoute({
    method: 'DELETE',
    path: '/api/session',
    summary: 'Sign this device out',
    auth: 'none',
    access: 'anyone',
    responses: { 204: null },
  }),
  readInvite: defineRoute({
    method: 'POST',
    path: '/api/invites/read',
    summary: 'Get who an invite is for, without using it',
    auth: 'none',
    access: 'anyone',
    body: z.strictObject({ secret: NonEmptyStringSchema.max(200) }),
    responses: { 200: z.strictObject({ name: MemberNameSchema, expiresAt: IsoDateTimeSchema }) },
    errors: [404, 429],
  }),
  acceptInvite: defineRoute({
    method: 'POST',
    path: '/api/invites/accept',
    summary: 'Use an invite: choose a password, and sign in',
    auth: 'none',
    access: 'anyone',
    body: z.strictObject({
      secret: NonEmptyStringSchema.max(200),
      password: PasswordSchema,
      device,
    }),
    responses: { 201: SessionSchema },
    errors: [404, 429],
  }),
};

export const deviceRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/devices',
    summary: 'List signed-in devices, including revoked ones',
    auth: 'device',
    query: listQuery(['name', 'createdAt', 'lastSeenAt'], '-createdAt', {}),
    responses: { 200: pageOf(DeviceSchema) },
  }),
  revoke: defineRoute({
    method: 'DELETE',
    path: '/api/devices/:deviceId',
    summary: 'Sign a device out',
    auth: 'device',
    params: z.strictObject({ deviceId: DeviceIdSchema }),
    responses: { 204: null },
    errors: [404],
  }),
};
