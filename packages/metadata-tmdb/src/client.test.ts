import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PluginError } from '@arrhub/contracts';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { TmdbClient } from './client.js';
import type { ResponseCache } from './client.js';

const v3Key = '0123456789abcdef0123456789abcdef';
const v4Token = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJ0ZXN0In0.c2lnbmF0dXJl';
const schema = z.object({ id: z.number() });

const answering = (response: () => Response | Promise<Response>) => {
  const requests: { url: URL; init: RequestInit | undefined }[] = [];
  const fetch = vi.fn((url: URL, init?: RequestInit) => {
    requests.push({ url, init });
    return Promise.resolve(response());
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
};

const json = (body: unknown, init?: ResponseInit) => Response.json(body, init);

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
  if (!(error instanceof PluginError))
    throw new Error(`expected a PluginError, got ${String(error)}`);
  return error;
};

describe('TmdbClient', () => {
  it('sends a v4 token as a bearer header', async () => {
    const { fetch, requests } = answering(() => json({ id: 11 }));
    const client = new TmdbClient({ credential: ` ${v4Token} `, fetch });
    await expect(client.get('/movie/11', { page: 1 }, schema, 60)).resolves.toEqual({ id: 11 });
    const [request] = requests;
    expect(request?.url.href).toBe('https://api.themoviedb.org/3/movie/11?language=en-US&page=1');
    expect(new Headers(request?.init?.headers).get('authorization')).toBe(`Bearer ${v4Token}`);
    expect(request?.init?.redirect).toBe('error');
  });

  it('sends a v3 key in the query', async () => {
    const { fetch, requests } = answering(() => json({ id: 11 }));
    const client = new TmdbClient({ credential: v3Key, fetch, language: 'de-DE' });
    await client.get('/movie/11', {}, schema, 60);
    expect(requests[0]?.url.searchParams.get('api_key')).toBe(v3Key);
    expect(requests[0]?.url.searchParams.get('language')).toBe('de-DE');
    expect(new Headers(requests[0]?.init?.headers).has('authorization')).toBe(false);
  });

  it('caches what it checked, under a key without the credential', async () => {
    const { fetch } = answering(() => json({ id: 11, extra: 'dropped' }));
    const { cache, entries } = memoryCache();
    const client = new TmdbClient({ credential: v3Key, fetch, cache });
    await client.get('/movie/11', { b: 2, a: 1, none: undefined }, schema, 60);
    await client.get('/movie/11', { a: 1, b: 2 }, schema, 60);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect([...entries]).toEqual([['/movie/11?a=1&b=2&language=en-US', { id: 11 }]]);
    expect(JSON.stringify([...entries])).not.toContain(v3Key);
  });

  it('fetches again when what was cached no longer fits', async () => {
    const { fetch } = answering(() => json({ id: 11 }));
    const { cache, entries } = memoryCache();
    entries.set('/movie/11?language=en-US', { id: 'old shape' });
    const client = new TmdbClient({ credential: v3Key, fetch, cache });
    await expect(client.get('/movie/11', {}, schema, 60)).resolves.toEqual({ id: 11 });
    expect(entries.get('/movie/11?language=en-US')).toEqual({ id: 11 });
  });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [404, 'not_found'],
    [400, 'bad_response'],
    [500, 'unreachable'],
    [503, 'unreachable'],
  ] as const)('reports HTTP %i as %s', async (status, kind) => {
    const { fetch } = answering(() => json({ status_code: 7 }, { status }));
    const client = new TmdbClient({ credential: v3Key, fetch });
    expect((await failureOf(client.get('/movie/11', {}, schema, 60))).kind).toBe(kind);
  });

  it('passes on how long to wait when rate limited', async () => {
    const { fetch } = answering(() => json({}, { status: 429, headers: { 'retry-after': '7' } }));
    const error = await failureOf(
      new TmdbClient({ credential: v3Key, fetch }).get('/x', {}, schema, 60),
    );
    expect(error).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 7 });
  });

  it('reports an answer it cannot read', async () => {
    const notJson = answering(() => new Response('<html>'));
    const client = new TmdbClient({ credential: v3Key, fetch: notJson.fetch });
    const error = await failureOf(client.get('/x', {}, schema, 60));
    expect(error.kind).toBe('bad_response');
    expect(error.cause).toBeUndefined();
    const wrongShape = answering(() => json({ id: 'eleven' }));
    const other = new TmdbClient({ credential: v3Key, fetch: wrongShape.fetch });
    expect((await failureOf(other.get('/x', {}, schema, 60))).kind).toBe('bad_response');
  });

  it('never lets the credential into an error', async () => {
    const { fetch } = answering(() => {
      throw new TypeError(`fetch failed for ?api_key=${v3Key}`, {
        cause: Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
      });
    });
    const error = await failureOf(
      new TmdbClient({ credential: v3Key, fetch }).get('/x', {}, schema, 60),
    );
    expect(error.kind).toBe('unreachable');
    expect(error.cause).toBeUndefined();
    expect(error.message).toBe('TMDB could not be reached (ENOTFOUND)');
    expect(JSON.stringify(error)).not.toContain(v3Key);
  });

  it('refuses a credential that could not go in a header, without quoting it', async () => {
    const { fetch } = answering(() => json({ id: 1 }));
    const credential = 'token with\nnewline';
    const error = await failureOf(new TmdbClient({ credential, fetch }).get('/x', {}, schema, 60));
    expect(error.kind).toBe('auth');
    expect(error.message).not.toContain('newline');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects with the reason when the caller aborts', async () => {
    const reason = new Error('stop');
    const { fetch } = answering(() => json({ id: 1 }));
    const client = new TmdbClient({ credential: v3Key, fetch });
    await expect(
      client.get('/x', {}, schema, 60, { signal: AbortSignal.abort(reason) }),
    ).rejects.toBe(reason);
    expect(fetch).not.toHaveBeenCalled();

    const controller = new AbortController();
    const slow = answering(() => {
      controller.abort(reason);
      throw new DOMException('aborted', 'AbortError');
    });
    const other = new TmdbClient({ credential: v3Key, fetch: slow.fetch });
    await expect(other.get('/x', {}, schema, 60, { signal: controller.signal })).rejects.toBe(
      reason,
    );
  });

  it('calls the configured address, such as a fake on loopback', async () => {
    const seen: string[] = [];
    const server = createServer((request, response) => {
      seen.push(request.url ?? '');
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"id":11}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as AddressInfo;
      const apiUrl = `http://127.0.0.1:${String(port)}/3/`;
      const client = new TmdbClient({ credential: v4Token, apiUrl });
      await expect(client.get('/movie/11', {}, schema, 60)).resolves.toEqual({ id: 11 });
      expect(seen).toEqual(['/3/movie/11?language=en-US']);
    } finally {
      server.close();
    }
  });
});
