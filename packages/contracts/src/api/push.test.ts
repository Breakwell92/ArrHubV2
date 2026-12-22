import { describe, expect, it } from 'vitest';
import { PushEndpointSchema, PushSubscriptionSchema } from './push.js';

describe('PushEndpointSchema', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://jmt17.google.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
    'https://web.push.apple.com/abc',
  ])('takes %s', (address) => {
    expect(PushEndpointSchema.safeParse(address).success).toBe(true);
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://127.0.0.1/',
    'https://media-server/',
    'https://evilgoogleapis.com/',
    'https://fcm.googleapis.com.evil.test/',
    'https://fcm.googleapis.com:8443/',
    'https://user@fcm.googleapis.com/',
    'not an address',
  ])('refuses %s', (address) => {
    expect(PushEndpointSchema.safeParse(address).success).toBe(false);
  });
});

it('wants keys of the right length', () => {
  const endpoint = 'https://web.push.apple.com/abc';
  const p256dh = Buffer.alloc(65, 4).toString('base64url');
  const auth = Buffer.alloc(16, 1).toString('base64url');
  const check = (keys: object) => PushSubscriptionSchema.safeParse({ endpoint, keys }).success;
  expect(check({ p256dh, auth })).toBe(true);
  expect(check({ p256dh: auth, auth })).toBe(false);
  expect(check({ p256dh, auth: `${auth}=` })).toBe(false);
});
