import { fileRoutes } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../app/feature.js';
import type { FeatureContext } from '../app/feature.js';
import { asAdmin, createTestApp } from '../testing/app.js';
import type { SignedVerifier } from './auth.js';

afterEach(() => {
  vi.useRealTimers();
});

const whoami = defineFeature(({ app }) => {
  // Says nothing about auth, as a careless feature would.
  app.get('/api/whoami', ({ caller }) => caller);
});
const url = '/api/whoami';

describe('a device route', () => {
  it('lets in the admin token and a paired device, and knows which it is', async () => {
    const { app, pairDevice } = await createTestApp({ features: { whoami } });
    expect((await app.inject({ url, headers: asAdmin })).json()).toEqual({ kind: 'admin' });
    const { device, headers } = pairDevice();
    const response = await app.inject({ url, headers });
    expect(response.json()).toMatchObject({ kind: 'device', device: { id: device.id } });
  });

  it.each([
    ['no header', undefined],
    ['an unknown token', 'Bearer nobody-knows-this-one'],
    ['the start of the admin token', 'Bearer test-admin-toke'],
    ['another scheme', 'Basic test-admin-token'],
    ['an empty token', 'Bearer '],
    ['a bare token', 'test-admin-token'],
  ])('refuses %s', async (_, authorization) => {
    const { app } = await createTestApp({ features: { whoami } });
    const response = await app.inject({
      url,
      headers: { ...(authorization && { authorization }) },
    });
    expect(response.statusCode).toBe(401);
    expect(response.headers['www-authenticate']).toBe('Bearer');
  });

  it('lets in an internal token as the admin, for this server only', async () => {
    let auth: FeatureContext['auth'] | undefined;
    const { app } = await createTestApp({
      features: {
        whoami,
        grab: (context) => {
          auth = context.auth;
        },
      },
    });
    const token = auth?.createInternalToken() ?? '';
    expect(token).toMatch(/^[\w-]{43}$/);
    const response = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
    expect(response.json()).toEqual({ kind: 'admin' });
    const other = await createTestApp({ features: { whoami } });
    const elsewhere = await other.app.inject({
      url,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(elsewhere.statusCode).toBe(401);
  });

  it('refuses a token in the URL', async () => {
    const { app } = await createTestApp({ features: { whoami } });
    expect((await app.inject(`${url}?token=test-admin-token`)).statusCode).toBe(401);
  });

  it('refuses a token from the moment it expires', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-01T12:00:00Z') });
    const { app, pairDevice } = await createTestApp({ features: { whoami } });
    const { headers } = pairDevice('2026-06-01T12:00:01.000Z');
    expect((await app.inject({ url, headers })).statusCode).toBe(200);
    vi.setSystemTime(new Date('2026-06-01T12:00:01Z'));
    expect((await app.inject({ url, headers })).statusCode).toBe(401);
  });

  it('refuses a revoked device, also with a token made since', async () => {
    const { app, database, pairDevice } = await createTestApp({ features: { whoami } });
    const { device, headers } = pairDevice();
    const other = pairDevice();
    database.devices.revoke(device.id);
    expect((await app.inject({ url, headers })).statusCode).toBe(401);

    const findToken = vi.spyOn(database.devices, 'findToken');
    findToken.mockReturnValue({ ...other.stored, deviceId: device.id });
    expect((await app.inject({ url, headers: other.headers })).statusCode).toBe(401);
  });

  it('records when a token was used, but not on every request', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-01T12:00:00Z') });
    const { app, database, pairDevice } = await createTestApp({ features: { whoami } });
    const touch = vi.spyOn(database.devices, 'touchToken');
    const { device, headers } = pairDevice();
    const lastSeen = () => database.devices.get(device.id)?.lastSeenAt;

    await app.inject({ url, headers });
    vi.setSystemTime(new Date('2026-06-01T12:04:59Z'));
    await app.inject({ url, headers });
    expect(touch).toHaveBeenCalledTimes(1);
    expect(lastSeen()).toBe('2026-06-01T12:00:00.000Z');
    vi.setSystemTime(new Date('2026-06-01T12:05:00Z'));
    await app.inject({ url, headers });
    expect(lastSeen()).toBe('2026-06-01T12:05:00.000Z');
  });

  it('refuses when the check itself fails', async () => {
    const { app, database } = await createTestApp({ features: { whoami } });
    vi.spyOn(database.devices, 'findToken').mockImplementation(() => {
      throw new Error('disk error');
    });
    const response = await app.inject({ url, headers: { authorization: 'Bearer some-token' } });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('disk error');
  });
});

describe('a signed route', () => {
  const link = '/api/files/00000000-0000-4000-8000-000000000001/stream?signature=good';
  const files = (verify?: SignedVerifier) =>
    defineFeature(({ route, auth }) => {
      if (verify) auth.setSignedVerifier(verify);
      route(fileRoutes.stream).handle((_input, _request, reply) => reply.send('bytes'));
    });
  const statusWith = async (verify?: SignedVerifier, headers = {}) => {
    const { app } = await createTestApp({ features: { files: files(verify) } });
    return (await app.inject({ url: link, headers })).statusCode;
  };

  it('refuses everyone until there is a verifier, the admin included', async () => {
    expect(await statusWith()).toBe(401);
    expect(await statusWith(undefined, asAdmin)).toBe(401);
  });

  it('does what the verifier says', async () => {
    const verify: SignedVerifier = (request) => request.url.endsWith('signature=good');
    expect(await statusWith(verify)).toBe(200);
    expect(await statusWith(() => false)).toBe(401);
    expect(await statusWith(() => Promise.resolve(false))).toBe(401);
    expect(await statusWith(() => Promise.reject(new Error('no key')))).toBe(500);
  });

  it('has one verifier', async () => {
    const both = { one: files(() => false), two: files(() => true) };
    await expect(createTestApp({ features: both })).rejects.toThrow('already a verifier');
  });
});
