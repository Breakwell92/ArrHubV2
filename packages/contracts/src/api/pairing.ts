import { z } from 'zod';
import {
  DeviceIdSchema,
  DeviceSchema,
  IsoDateTimeSchema,
  NonEmptyStringSchema,
  UrlSchema,
} from '../domain/index.js';
import { listQuery, pageOf } from './common.js';
import { defineRoute } from './route.js';

/** Where the server can be reached: at home, and from anywhere over Tailscale. */
export const ServerAddressesSchema = z.strictObject({
  lan: UrlSchema,
  tailscale: UrlSchema.optional(),
});
export type ServerAddresses = z.infer<typeof ServerAddressesSchema>;

export const PairingCodeSchema = z
  .string()
  .regex(/^[A-Z0-9]{6}$/, 'expected 6 capital letters or digits');

/** The QR code holds this object as JSON. `secret` works once. */
export const PairingQrSchema = z.strictObject({
  addresses: ServerAddressesSchema,
  secret: NonEmptyStringSchema,
});
export type PairingQr = z.infer<typeof PairingQrSchema>;

export const PairingOfferSchema = z.strictObject({
  code: PairingCodeSchema,
  qr: PairingQrSchema,
  expiresAt: IsoDateTimeSchema,
});
export type PairingOffer = z.infer<typeof PairingOfferSchema>;

const deviceFields = DeviceSchema.pick({ name: true, platform: true });

export const PairingClaimSchema = z.discriminatedUnion('method', [
  deviceFields.extend({ method: z.literal('code'), code: PairingCodeSchema }),
  deviceFields.extend({ method: z.literal('qr'), secret: NonEmptyStringSchema }),
]);

/** The only time the device token is sent. The server keeps just its hash. */
export const PairedDeviceSchema = z.strictObject({
  token: NonEmptyStringSchema,
  device: DeviceSchema,
  addresses: ServerAddressesSchema,
});
export type PairedDevice = z.infer<typeof PairedDeviceSchema>;

export const pairingRoutes = {
  createOffer: defineRoute({
    method: 'POST',
    path: '/api/pairing/offers',
    summary: 'Create a QR code and 6-character code that pair one device within 5 minutes',
    auth: 'device',
    responses: { 201: PairingOfferSchema },
  }),
  claim: defineRoute({
    method: 'POST',
    path: '/api/pairing/claims',
    summary: 'Exchange a pairing code or QR secret for a device token',
    auth: 'none',
    body: PairingClaimSchema,
    responses: { 201: PairedDeviceSchema },
    errors: [404, 410, 429],
  }),
};

export const deviceRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/devices',
    summary: 'List paired devices, including revoked ones',
    auth: 'device',
    query: listQuery(['name', 'createdAt', 'lastSeenAt'], '-createdAt', {}),
    responses: { 200: pageOf(DeviceSchema) },
  }),
  revoke: defineRoute({
    method: 'DELETE',
    path: '/api/devices/:deviceId',
    summary: "Revoke a device's token",
    auth: 'device',
    params: z.strictObject({ deviceId: DeviceIdSchema }),
    responses: { 204: null },
    errors: [404],
  }),
};
