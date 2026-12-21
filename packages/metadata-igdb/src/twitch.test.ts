import { describe, expect, it } from 'vitest';
import { credentials, failureOf, fixture, fakeClock, fakeServices } from './testing/fakes.js';
import { TwitchTokens } from './twitch.js';

describe('TwitchTokens', () => {
  it('asks for a client-credentials token, with the secret in the body', async () => {
    const { fetch, tokenRequests } = fakeServices(
      () => [],
      () => 'twitch-token',
    );
    const tokens = new TwitchTokens({ ...credentials, fetch, clock: fakeClock().clock });
    await expect(tokens.token()).resolves.toBe('fake-igdb-token-aaaaaaaaaaaaaaaa');
    const [request] = tokenRequests;
    expect(request?.url).toBe('https://id.twitch.tv/oauth2/token');
    expect(request?.url).not.toContain(credentials.clientSecret);
    expect(request?.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(request?.body))).toEqual({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      grant_type: 'client_credentials',
    });
  });

  it('keeps a token until shortly before it runs out', async () => {
    const { fetch, tokenRequests } = fakeServices(
      () => [],
      (index) => ({ access_token: `token-${String(index + 1)}`, expires_in: 3600 }),
    );
    const time = fakeClock();
    const tokens = new TwitchTokens({ ...credentials, fetch, clock: time.clock });
    await expect(tokens.token()).resolves.toBe('token-1');
    // Replaced 5 minutes early.
    time.advance(3600_000 - 300_000 - 1);
    await expect(tokens.token()).resolves.toBe('token-1');
    time.advance(1);
    await expect(tokens.token()).resolves.toBe('token-2');
    expect(tokenRequests).toHaveLength(2);
  });

  it('replaces a short-lived token at half its life', async () => {
    const { fetch } = fakeServices(
      () => [],
      (index) => ({ access_token: `token-${String(index + 1)}`, expires_in: 60 }),
    );
    const time = fakeClock();
    const tokens = new TwitchTokens({ ...credentials, fetch, clock: time.clock });
    await tokens.token();
    time.advance(29_999);
    await expect(tokens.token()).resolves.toBe('token-1');
    time.advance(1);
    await expect(tokens.token()).resolves.toBe('token-2');
  });

  it('shares one request between callers at the same time', async () => {
    const { fetch, tokenRequests } = fakeServices(() => []);
    const tokens = new TwitchTokens({ ...credentials, fetch, clock: fakeClock().clock });
    await expect(Promise.all([tokens.token(), tokens.token()])).resolves.toEqual([
      'token-1',
      'token-1',
    ]);
    expect(tokenRequests).toHaveLength(1);
  });

  it('fetches another after an invalidation, but only of the current token', async () => {
    const { fetch } = fakeServices(() => []);
    const tokens = new TwitchTokens({ ...credentials, fetch, clock: fakeClock().clock });
    await tokens.token();
    tokens.invalidate('some-older-token');
    await expect(tokens.token()).resolves.toBe('token-1');
    tokens.invalidate('token-1');
    await expect(tokens.token()).resolves.toBe('token-2');
  });

  it.each([
    [400, 'auth'],
    [403, 'auth'],
    [429, 'rate_limited'],
    [500, 'unreachable'],
  ] as const)('reports HTTP %i as %s, without the secret', async (status, kind) => {
    const { fetch } = fakeServices(
      () => [],
      () => (status === 400 ? Response.json(fixture('twitch-invalid-client'), { status }) : status),
    );
    const tokens = new TwitchTokens({ ...credentials, fetch, clock: fakeClock().clock });
    const error = await failureOf(tokens.token());
    expect(error.kind).toBe(kind);
    expect(error.message).not.toContain(credentials.clientSecret);
    expect(error.cause).toBeUndefined();
  });

  it('reports a token answer it cannot read', async () => {
    const { fetch } = fakeServices(
      () => [],
      () => ({ access_token: '', expires_in: 10 }),
    );
    const tokens = new TwitchTokens({ ...credentials, fetch, clock: fakeClock().clock });
    expect((await failureOf(tokens.token())).kind).toBe('bad_response');
  });

  it('reports a network failure by its code only', async () => {
    const fetch = () =>
      Promise.reject(
        new TypeError(`fetch failed for client_secret=${credentials.clientSecret}`, {
          cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
        }),
      );
    const tokens = new TwitchTokens({ ...credentials, fetch, clock: fakeClock().clock });
    const error = await failureOf(tokens.token());
    expect(error.kind).toBe('unreachable');
    expect(error.message).toBe('Twitch could not be reached (ENOTFOUND)');
    expect(error.cause).toBeUndefined();
  });

  it('refuses credentials with characters they never have, without sending them', async () => {
    const { fetch, tokenRequests } = fakeServices(() => []);
    const tokens = new TwitchTokens({
      clientId: 'an id',
      clientSecret: credentials.clientSecret,
      fetch,
      clock: fakeClock().clock,
    });
    expect((await failureOf(tokens.token())).kind).toBe('auth');
    expect(tokenRequests).toHaveLength(0);
  });
});
