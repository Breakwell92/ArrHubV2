import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { PluginError } from '@arrhub/contracts';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AniListClient } from './client.js';
import type { Clock, ResponseCache } from './client.js';

// docs-* fixtures are the examples in AniList's docs. See the README.
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures', `${name}.json`), 'utf8'));

const schema = z.object({ Media: z.object({ id: z.number() }) });
const query = 'query ($id: Int) { Media(id: $id) { id } }';

const answering = (response: () => Response | Promise<Response>) => {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    requests.push({ url, init });
    return Promise.resolve(response());
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
};

const json = (body: unknown, init?: ResponseInit) => Response.json(body, init);
const media = (id = 1) => json({ data: { Media: { id } } });

/** A clock that moves only when the client sleeps. */
const fakeClock = (start = 1_000_000) => {
  let time = start;
  const sleeps: number[] = [];
  const clock: Clock = {
    now: () => time,
    sleep: (ms) => {
      sleeps.push(ms);
      time += Math.max(0, ms);
      return Promise.resolve();
    },
  };
  return { clock, sleeps, advance: (ms: number) => (time += ms) };
};

const memoryCache = () => {
  const entries = new Map<string, unknown>();
  const cache: ResponseCache = {
    get: (key) => entries.get(key),
    set: (key, value) => entries.set(key, structuredClone(value)),
  };
  return { cache, entries };
};

const failureOf = async (work: Promise<unknown>): Promise<PluginError> => {
  const error: unknown = await work.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof PluginError)) {
    throw new Error(`expected a PluginError, got ${String(error)}`);
  }
  return error;
};

describe('AniListClient', () => {
  it('POSTs the query and variables as JSON', async () => {
    const { fetch, requests } = answering(() => media(15125));
    const client = new AniListClient({ fetch, clock: fakeClock().clock });
    await expect(
      client.query('media', query, { id: 15125, none: undefined }, schema, 60),
    ).resolves.toEqual({ Media: { id: 15125 } });
    const [request] = requests;
    expect(request?.url).toBe('https://graphql.anilist.co');
    expect(request?.init?.method).toBe('POST');
    expect(request?.init?.redirect).toBe('error');
    expect(new Headers(request?.init?.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(request?.init?.body as string)).toEqual({ query, variables: { id: 15125 } });
  });

  it("reads the docs' example answer", async () => {
    const { fetch } = answering(() => json(fixture('docs-media-15125')));
    const client = new AniListClient({ fetch, clock: fakeClock().clock });
    const titled = schema.extend({
      Media: z.object({ id: z.number(), title: z.object({ romaji: z.string() }) }),
    });
    await expect(client.query('media', query, {}, titled, 60)).resolves.toEqual({
      Media: { id: 15125, title: { romaji: 'Teekyuu' } },
    });
  });

  it('caches what it checked, by name and variables', async () => {
    const { fetch } = answering(() => json({ data: { Media: { id: 1, extra: 'dropped' } } }));
    const { cache, entries } = memoryCache();
    const client = new AniListClient({ fetch, cache, clock: fakeClock().clock });
    await client.query('media', query, { b: 2, a: 1 }, schema, 60);
    await client.query('media', query, { a: 1, b: 2 }, schema, 60);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect([...entries]).toEqual([['media?a=1&b=2', { Media: { id: 1 } }]]);
  });

  it('fetches again when what was cached no longer fits', async () => {
    const { fetch } = answering(() => media(1));
    const { cache, entries } = memoryCache();
    entries.set('media?', { Media: { id: 'old shape' } });
    const client = new AniListClient({ fetch, cache, clock: fakeClock().clock });
    await expect(client.query('media', query, {}, schema, 60)).resolves.toEqual({
      Media: { id: 1 },
    });
    expect(entries.get('media?')).toEqual({ Media: { id: 1 } });
  });

  it.each([
    [404, 'media-not-found', 'not_found'],
    [403, 'docs-api-disabled', 'unreachable'],
    [400, 'docs-query-error', 'bad_response'],
    [500, undefined, 'unreachable'],
  ] as const)('reports HTTP %i as %s, without quoting AniList', async (status, name, kind) => {
    const body = name ? fixture(name) : {};
    const { fetch } = answering(() => json(body, { status }));
    const client = new AniListClient({ fetch, clock: fakeClock().clock });
    const error = await failureOf(client.query('media', query, {}, schema, 60));
    expect(error.kind).toBe(kind);
    expect(error.cause).toBeUndefined();
    expect(error.message).not.toMatch(/Discord|nonexistentField|Not Found\./);
  });

  it('reports GraphQL errors that come with HTTP 200', async () => {
    const notFound = answering(() => json(fixture('media-not-found')));
    const client = new AniListClient({ fetch: notFound.fetch, clock: fakeClock().clock });
    expect((await failureOf(client.query('media', query, {}, schema, 60))).kind).toBe('not_found');
    const invalid = answering(() => json(fixture('docs-query-error')));
    const other = new AniListClient({ fetch: invalid.fetch, clock: fakeClock().clock });
    expect((await failureOf(other.query('media', query, {}, schema, 60))).kind).toBe(
      'bad_response',
    );
  });

  it('reports an answer it cannot read', async () => {
    const notJson = answering(() => new Response('<html>'));
    const client = new AniListClient({ fetch: notJson.fetch, clock: fakeClock().clock });
    const error = await failureOf(client.query('media', query, {}, schema, 60));
    expect(error.kind).toBe('bad_response');
    expect(error.cause).toBeUndefined();
    const wrongShape = answering(() => json({ data: { Media: { id: 'one' } } }));
    const other = new AniListClient({ fetch: wrongShape.fetch, clock: fakeClock().clock });
    const mismatch = await failureOf(other.query('media', query, {}, schema, 60));
    expect(mismatch.kind).toBe('bad_response');
    expect(mismatch.cause).toBeUndefined();
  });

  it('reports a network failure by its code only', async () => {
    const { fetch } = answering(() => {
      throw new TypeError('fetch failed for https://graphql.anilist.co', {
        cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
      });
    });
    const client = new AniListClient({ fetch, clock: fakeClock().clock });
    const error = await failureOf(client.query('media', query, {}, schema, 60));
    expect(error.kind).toBe('unreachable');
    expect(error.cause).toBeUndefined();
    expect(error.message).toBe('AniList could not be reached (ENOTFOUND)');
  });

  it('spaces requests evenly, and follows a lower limit from AniList', async () => {
    const { fetch } = answering(() =>
      json(
        { data: { Media: { id: 1 } } },
        {
          headers: { 'x-ratelimit-limit': '30', 'x-ratelimit-remaining': '29' },
        },
      ),
    );
    const { clock, sleeps } = fakeClock();
    const client = new AniListClient({ fetch, clock });
    for (const id of [1, 2, 3]) await client.query('media', query, { id }, schema, 60);
    // 90 a minute until AniList says 30.
    expect(sleeps).toEqual([0, 667, 2000]);
  });

  it('never goes above the configured limit', async () => {
    const { fetch } = answering(() =>
      json(
        { data: { Media: { id: 1 } } },
        {
          headers: { 'x-ratelimit-limit': '90' },
        },
      ),
    );
    const { clock, sleeps } = fakeClock();
    const client = new AniListClient({ fetch, clock, requestsPerMinute: 20 });
    for (const id of [1, 2]) await client.query('media', query, { id }, schema, 60);
    expect(sleeps).toEqual([0, 3000]);
  });

  it('waits a minute when AniList says none are left', async () => {
    const { fetch } = answering(() =>
      json(
        { data: { Media: { id: 1 } } },
        {
          headers: { 'x-ratelimit-limit': '30', 'x-ratelimit-remaining': '0' },
        },
      ),
    );
    const { clock, sleeps } = fakeClock();
    const client = new AniListClient({ fetch, clock });
    for (const id of [1, 2]) await client.query('media', query, { id }, schema, 60);
    expect(sleeps).toEqual([0, 60_000]);
  });

  it('after a 429, waits for Retry-After without asking again', async () => {
    const { fetch } = answering(() =>
      json(fixture('docs-rate-limited'), { status: 429, headers: { 'retry-after': '30' } }),
    );
    const { clock, advance } = fakeClock();
    const client = new AniListClient({ fetch, clock });
    const first = await failureOf(client.query('media', query, { id: 1 }, schema, 60));
    expect(first).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 30 });
    advance(10_000);
    const second = await failureOf(client.query('media', query, { id: 2 }, schema, 60));
    expect(second).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 20 });
    expect(fetch).toHaveBeenCalledTimes(1);
    advance(20_000);
    await failureOf(client.query('media', query, { id: 3 }, schema, 60));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('waits a minute after a 429 without Retry-After', async () => {
    const { fetch } = answering(() => json(fixture('docs-rate-limited'), { status: 429 }));
    const client = new AniListClient({ fetch, clock: fakeClock().clock });
    const error = await failureOf(client.query('media', query, {}, schema, 60));
    expect(error.retryAfterSeconds).toBe(60);
  });

  it('rejects with the reason when the caller aborts', async () => {
    const reason = new Error('stop');
    const { fetch } = answering(() => media(1));
    const client = new AniListClient({ fetch, clock: fakeClock().clock });
    await expect(
      client.query('media', query, {}, schema, 60, { signal: AbortSignal.abort(reason) }),
    ).rejects.toBe(reason);
    expect(fetch).not.toHaveBeenCalled();

    const controller = new AbortController();
    const slow = answering(() => {
      controller.abort(reason);
      throw new DOMException('aborted', 'AbortError');
    });
    const other = new AniListClient({ fetch: slow.fetch, clock: fakeClock().clock });
    await expect(
      other.query('media', query, {}, schema, 60, { signal: controller.signal }),
    ).rejects.toBe(reason);
  });

  it('stops waiting for a slot when the caller aborts', async () => {
    vi.useFakeTimers();
    try {
      const reason = new Error('stop');
      const { fetch } = answering(() => media(1));
      const client = new AniListClient({ fetch, requestsPerMinute: 1 });
      await client.query('media', query, { id: 1 }, schema, 60);
      const controller = new AbortController();
      const waiting = client.query('media', query, { id: 2 }, schema, 60, {
        signal: controller.signal,
      });
      const settled = expect(waiting).rejects.toBe(reason);
      await vi.advanceTimersByTimeAsync(1000);
      controller.abort(reason);
      await settled;
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('posts to the configured address, such as a fake on loopback', async () => {
    const seen: string[] = [];
    const server = createServer((request, response) => {
      seen.push(`${request.method ?? ''} ${request.url ?? ''}`);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"data":{"Media":{"id":1}}}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const url = `http://127.0.0.1:${String(port)}/graphql`;
      const client = new AniListClient({ url, clock: fakeClock().clock });
      await expect(client.query('media', query, { id: 1 }, schema, 60)).resolves.toEqual({
        Media: { id: 1 },
      });
      expect(seen).toEqual(['POST /graphql']);
    } finally {
      server.close();
    }
  });
});
