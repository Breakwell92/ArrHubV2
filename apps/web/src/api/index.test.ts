import { ApiError } from '@arrhub/contracts/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { getDeviceToken, setDeviceToken } from './device-token';
import { api, onSignedOut, signedIn } from './index';

const signedOut = vi.fn();
const refuse = () =>
  Response.json({ type: 'about:blank', title: 'Sign in first', status: 401 }, { status: 401 });

beforeEach(() => {
  localStorage.clear();
  signedOut.mockReset();
  onSignedOut(signedOut);
});

it('sends the device token, and forgets it when the server refuses it', async () => {
  setDeviceToken('old');
  const fetch = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(refuse()));
  vi.stubGlobal('fetch', fetch);
  await expect(api.system.status()).rejects.toBeInstanceOf(ApiError);
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('Authorization')).toBe('Bearer old');
  expect(getDeviceToken()).toBeUndefined();
  expect(signedOut).toHaveBeenCalledOnce();
});

it('asks a device without a token to sign in', async () => {
  vi.stubGlobal('fetch', () => Promise.resolve(refuse()));
  await expect(api.system.status()).rejects.toMatchObject({ status: 401 });
  expect(signedOut).toHaveBeenCalledOnce();
});

it('ignores a late refusal of a request from before signing in', async () => {
  setDeviceToken('old');
  vi.stubGlobal('fetch', () => {
    setDeviceToken('new');
    signedIn();
    return Promise.resolve(refuse());
  });
  await expect(api.system.status()).rejects.toMatchObject({ status: 401 });
  expect(getDeviceToken()).toBe('new');
  expect(signedOut).not.toHaveBeenCalled();
});

it('sends no token to an open server, and stays signed in', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(() =>
    Promise.resolve(Response.json({ status: 'ok' })),
  );
  vi.stubGlobal('fetch', fetch);
  await api.system.status().catch(() => undefined);
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).has('Authorization')).toBe(false);
  expect(signedOut).not.toHaveBeenCalled();
});
