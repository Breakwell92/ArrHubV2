import { z } from 'zod';
import { NonEmptyStringSchema } from '../domain/index.js';
import { CheckResultSchema } from './common.js';
import { defineRoute } from './route.js';

/**
 * What a phone or browser can be told about:
 * - `download_finished`: a download is in the library. A member hears of those they asked for.
 * - `request`: someone asked for a title, or a member's own request got its answer.
 * - `needs_attention`: Needs attention has a new item, or a download could not be imported. For admins only.
 */
export const PushAlertSchema = z.enum(['download_finished', 'request', 'needs_attention']);
export type PushAlert = z.infer<typeof PushAlertSchema>;

export const pushAlerts = PushAlertSchema.options;

/** The browser makers' push services. A subscription anywhere else is refused. */
const pushServices = ['googleapis.com', 'google.com', 'mozilla.com', 'windows.com', 'apple.com'];

const isPushService = (address: string): boolean => {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname, port, username } = new URL(address);
  return (
    protocol === 'https:' &&
    port === '' &&
    username === '' &&
    pushServices.some((service) => hostname.endsWith(`.${service}`))
  );
};

/**
 * Where one browser's notifications are sent. The server posts to this address, so it takes only
 * a push service's.
 */
export const PushEndpointSchema = z
  .string()
  .max(2000)
  .refine(isPushService, "expected a browser push service's address");

const base64Url = (bytes: number) =>
  z
    .string()
    .regex(/^[\w-]+$/, 'expected base64url')
    .refine(
      (value) => Math.floor((value.length * 3) / 4) === bytes,
      `expected ${String(bytes)} bytes`,
    );

/** What a browser gives when it subscribes. Notifications are encrypted with its keys. */
export const PushSubscriptionSchema = z.strictObject({
  endpoint: PushEndpointSchema,
  keys: z.strictObject({ p256dh: base64Url(65), auth: base64Url(16) }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;

/** `publicKey` is the server's, in base64url, for the browser's `applicationServerKey`. */
export const PushConfigSchema = z.strictObject({ publicKey: NonEmptyStringSchema });
export type PushConfig = z.infer<typeof PushConfigSchema>;

/** Leave `alerts` out to keep what this browser chose before, or get every alert the first time. */
export const SavePushSubscriptionSchema = PushSubscriptionSchema.extend({
  alerts: z.array(PushAlertSchema).optional(),
});
export type SavePushSubscription = z.infer<typeof SavePushSubscriptionSchema>;

export const PushChoiceSchema = z.strictObject({ alerts: z.array(PushAlertSchema) });
export type PushChoice = z.infer<typeof PushChoiceSchema>;

/** The endpoint goes in the body, not the path, so it stays out of logs. */
const EndpointBodySchema = z.strictObject({ endpoint: PushEndpointSchema });

/**
 * The encrypted JSON of a notification, which the web UI's service worker shows. A later one with
 * the same `tag` replaces it. `path` is the screen it opens.
 */
export const PushMessageSchema = z.strictObject({
  title: NonEmptyStringSchema,
  body: NonEmptyStringSchema,
  tag: NonEmptyStringSchema,
  path: z.string().startsWith('/'),
});
export type PushMessage = z.infer<typeof PushMessageSchema>;

export const pushRoutes = {
  getConfig: defineRoute({
    method: 'GET',
    path: '/api/push',
    summary: "Get the server's key, which a browser needs to subscribe to notifications",
    auth: 'device',
    access: 'member',
    responses: { 200: PushConfigSchema },
  }),
  save: defineRoute({
    method: 'PUT',
    path: '/api/push/subscription',
    summary: "Turn on this browser's notifications, or change which it gets",
    auth: 'device',
    access: 'member',
    body: SavePushSubscriptionSchema,
    responses: { 200: PushChoiceSchema },
  }),
  remove: defineRoute({
    method: 'POST',
    path: '/api/push/subscription/remove',
    summary: "Turn off this browser's notifications",
    auth: 'device',
    access: 'member',
    body: EndpointBodySchema,
    responses: { 204: null },
  }),
  test: defineRoute({
    method: 'POST',
    path: '/api/push/subscription/test',
    summary: 'Send this browser a test notification',
    auth: 'device',
    access: 'member',
    body: EndpointBodySchema,
    responses: { 200: CheckResultSchema },
    errors: [404],
  }),
};
