import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { IgdbClient, maxCacheSeconds } from './client.js';
import {
  credentials,
  failureOf,
  fakeClock,
  fixture,
  fakeServices,
  memoryCache,
  urlOf,
} from './testing/fakes.js';

const schema = z.array(z.object({ id: z.number() }));
const body = 'fields name; where id = 1942; limit 1;';

const clientWith = (
  services: ReturnType<typeof fakeServices>,
  extra: Partial<ConstructorParameters<typeof IgdbClient>[0]> = {},
) => new IgdbClient({ ...credentials, fetch: services.fetch, clock: fakeClock().clock, ...extra });

describe('IgdbClient', () => {
  it('POSTs the query with the client id and token', async () => {
    const services = fakeServices(() => [{ id: 1942 }]);
    const client = clientWith(services);
    await expect(client.query('games', body, schema, 60)).resolves.toEqual([{ id: 1942 }]);
    const [request] = services.igdbRequests;
    expect(request?.url).toBe('https://api.igdb.com/v4/games');
    expect(request?.body).toBe(body);
    expect(request?.headers.get('client-id')).toBe(credentials.clientId);
    expect(request?.headers.get('authorization')).toBe('Bearer token-1');
    expect(request?.headers.get('content-type')).toBe('text/plain');
  });

  it('caches what it checked, by endpoint and query, with no credential in it', async () => {
    const services = fakeServices(() => [{ id: 1942, name: 'dropped' }]);
    const { cache, entries } = memoryCache();
    const client = clientWith(services, { cache });
    await client.query('games', body, schema, 60);
    await client.query('games', body, schema, 60);
    expect(services.igdbRequests).toHaveLength(1);
    expect([...entries]).toEqual([[`games:${body}`, [{ id: 1942 }]]]);
    expect(JSON.stringify([...entries])).not.toMatch(/token-1|fake-client/);
  });

  it('keeps nothing longer than a day, whatever it is asked', async () => {
    const services = fakeServices(() => [{ id: 1942 }]);
    const { cache, ttls } = memoryCache();
    const client = clientWith(services, { cache });
    await client.query('games', body, schema, 7 * 24 * 60 * 60);
    expect(maxCacheSeconds).toBe(24 * 60 * 60);
    expect(ttls.get(`games:${body}`)).toBe(maxCacheSeconds);
  });

  it('asks without caching through ask', async () => {
    const services = fakeServices(() => [{ id: 1942 }]);
    const { cache, entries } = memoryCache();
    const client = clientWith(services, { cache });
    await client.ask('games', body, schema);
    await client.ask('games', body, schema);
    expect(services.igdbRequests).toHaveLength(2);
    expect(entries.size).toBe(0);
  });

  it('fetches again when what was cached no longer fits', async () => {
    const services = fakeServices(() => [{ id: 1 }]);
    const { cache, entries } = memoryCache();
    entries.set(`games:${body}`, [{ id: 'old shape' }]);
    const client = clientWith(services, { cache });
    await expect(client.query('games', body, schema, 60)).resolves.toEqual([{ id: 1 }]);
    expect(entries.get(`games:${body}`)).toEqual([{ id: 1 }]);
  });

  it('gets a new token and sends once more after a 401', async () => {
    const services = fakeServices((_request, index) => (index === 0 ? 401 : [{ id: 1 }]));
    const client = clientWith(services);
    await expect(client.query('games', body, schema, 60)).resolves.toEqual([{ id: 1 }]);
    expect(services.tokenRequests).toHaveLength(2);
    expect(services.igdbRequests.map((request) => request.headers.get('authorization'))).toEqual([
      'Bearer token-1',
      'Bearer token-2',
    ]);
  });

  it('gives up after a second 401', async () => {
    const services = fakeServices(() => 401);
    const client = clientWith(services);
    const error = await failureOf(client.query('games', body, schema, 60));
    expect(error.kind).toBe('auth');
    expect(services.igdbRequests).toHaveLength(2);
  });

  it.each([
    [400, 'bad_response'],
    [403, 'auth'],
    [404, 'not_found'],
    [500, 'unreachable'],
  ] as const)('reports HTTP %i as %s, without quoting IGDB', async (status, kind) => {
    const services = fakeServices(() =>
      Response.json(status === 400 ? fixture('igdb-syntax-error') : {}, { status }),
    );
    const error = await failureOf(clientWith(services).query('games', body, schema, 60));
    expect(error.kind).toBe(kind);
    expect(error.cause).toBeUndefined();
    expect(error.message).not.toMatch(/Syntax Error|token-1/);
  });

  it('reports an answer it cannot read', async () => {
    const notJson = fakeServices(() => new Response('<html>'));
    const error = await failureOf(clientWith(notJson).query('games', body, schema, 60));
    expect(error.kind).toBe('bad_response');
    const wrongShape = fakeServices(() => [{ id: 'one' }]);
    const mismatch = await failureOf(clientWith(wrongShape).query('games', body, schema, 60));
    expect(mismatch.kind).toBe('bad_response');
    // Says where, but not what IGDB sent.
    expect(mismatch.message).toBe('IGDB sent something unexpected in 0.id');
  });

  it('reports a network failure by its code only', async () => {
    const services = fakeServices(() => []);
    const fetch: typeof globalThis.fetch = (input, init) =>
      urlOf(input).startsWith('https://api.igdb.com/')
        ? Promise.reject(
            new TypeError('fetch failed', {
              cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
            }),
          )
        : services.fetch(input, init);
    const client = new IgdbClient({ ...credentials, fetch, clock: fakeClock().clock });
    const error = await failureOf(client.query('games', body, schema, 60));
    expect(error.kind).toBe('unreachable');
    expect(error.message).toBe('IGDB could not be reached (ENOTFOUND)');
  });

  it('spaces requests to 4 a second', async () => {
    const services = fakeServices(() => []);
    const time = fakeClock();
    const client = new IgdbClient({ ...credentials, fetch: services.fetch, clock: time.clock });
    for (const id of [1, 2, 3]) {
      await client.query('games', `where id = ${String(id)};`, schema, 60);
    }
    expect(time.sleeps).toEqual([0, 250, 250]);
  });

  it('sends none for a while after a 429', async () => {
    const services = fakeServices((_request, index) =>
      index === 0 ? new Response('', { status: 429, headers: { 'retry-after': '3' } }) : [],
    );
    const time = fakeClock();
    const client = new IgdbClient({ ...credentials, fetch: services.fetch, clock: time.clock });
    const first = await failureOf(client.query('games', 'a;', schema, 60));
    expect(first.kind).toBe('rate_limited');
    expect(first.retryAfterSeconds).toBe(3);
    const second = await failureOf(client.query('games', 'b;', schema, 60));
    expect(second.kind).toBe('rate_limited');
    expect(services.igdbRequests).toHaveLength(1);
    time.advance(3000);
    await expect(client.query('games', 'c;', schema, 60)).resolves.toEqual([]);
  });

  it('keeps no more than 8 requests open at once', async () => {
    let open = 0;
    let most = 0;
    const services = fakeServices(() => []);
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (!urlOf(input).startsWith('https://api.igdb.com/')) return services.fetch(input, init);
      open += 1;
      most = Math.max(most, open);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open -= 1;
      return Response.json([]);
    };
    const client = new IgdbClient({ ...credentials, fetch, clock: fakeClock().clock });
    await Promise.all(
      Array.from({ length: 12 }, (_, id) =>
        client.query('games', `where id = ${String(id)};`, schema, 60),
      ),
    );
    expect(most).toBe(8);
  });
});
