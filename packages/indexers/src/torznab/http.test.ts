import { once } from 'node:events';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { PluginError } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeText, HttpClient, statusError, type HttpSettings } from './http.js';

const key = 'k3y-of-mine';
const servers: Server[] = [];

/** A server on this machine only. Another port counts as another host. */
async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener).listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }
});

const client = (settings: HttpSettings = {}) =>
  new HttpClient({ minIntervalMs: 0, secrets: [key], ...settings });

async function failure(promise: Promise<unknown>): Promise<PluginError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof PluginError)) throw new Error(`not a PluginError: ${String(error)}`);
  expect(error.message).not.toContain(key);
  expect(error.cause).toBeUndefined();
  return error;
}

describe('HttpClient', () => {
  it('sends a login from the address as a header', async () => {
    const url = await serve((request, response) => response.end(request.headers.authorization));
    const response = await client().get(url.replace('//', '//me:p%40ss@'));
    expect(decodeText(response)).toBe(`Basic ${Buffer.from('me:p@ss').toString('base64')}`);
  });

  it('follows redirects on the same host with the key', async () => {
    const url = await serve((request, response) => {
      if (request.url?.startsWith('/old')) {
        response.writeHead(301, { location: `/new?apikey=${key}` }).end();
      } else response.end(request.url);
    });
    expect(decodeText(await client().get(`${url}/old`))).toBe(`/new?apikey=${key}`);
  });

  it('never takes a key to another host', async () => {
    const other = vi.fn<RequestListener>((_, response) => response.end('other'));
    const otherUrl = await serve(other);
    const url = await serve((request, response) => {
      response.writeHead(302, { location: `${otherUrl}${request.url ?? ''}` }).end();
    });
    const links = [`/api?apikey=${key}`, `/dl/${key}/1.torrent`, '/dl?passkey=some-other-key'];
    for (const link of links) {
      expect((await failure(client().get(url + link))).kind).toBe('bad_response');
    }
    expect(other).not.toHaveBeenCalled();
    expect(decodeText(await client().get(`${url}/dl/1.torrent`))).toBe('other');
  });

  it('refuses a redirect to anything but the web, or to nowhere', async () => {
    const url = await serve((request, response) => {
      const locations: Record<string, string> = { '/file': 'file:///etc/passwd', '/loop': '/loop' };
      const location = locations[request.url ?? ''];
      response.writeHead(302, location ? { location } : {}).end();
    });
    for (const path of ['/file', '/loop', '/none']) {
      expect((await failure(client().get(url + path))).kind).toBe('bad_response');
    }
    expect((await failure(client().get('file:///etc/passwd'))).kind).toBe('bad_response');
  });

  it('refuses a redirect from https to http', async () => {
    const fetch = vi.fn(() =>
      Promise.resolve(
        new Response(null, { status: 301, headers: { location: 'http://a.example' } }),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    try {
      expect((await failure(client().get('https://a.example'))).kind).toBe('bad_response');
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('returns a magnet link it was redirected to', async () => {
    const magnetUri = 'magnet:?xt=urn:btih:9fb267cff5ae5603f07a347676ec3bf3e35f75e1&dn=A+B';
    const url = await serve((_, response) =>
      response.writeHead(301, { location: magnetUri }).end(),
    );
    expect(await client().get(url)).toMatchObject({ magnetUri });
  });

  it('limits the size after decompression', async () => {
    const url = await serve((_, response) => {
      response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('a'.repeat(100_000)));
    });
    expect((await client({ maxBytes: 100_000 }).get(url)).body).toHaveLength(100_000);
    expect((await failure(client({ maxBytes: 99_999 }).get(url))).kind).toBe('bad_response');
  });

  it('times out while waiting for the answer or for the rest of it', async () => {
    const url = await serve((request, response) => {
      if (request.url === '/half') response.write('half');
    });
    for (const path of ['/', '/half']) {
      expect(await failure(client({ timeoutMs: 50 }).get(url + path))).toMatchObject({
        kind: 'unreachable',
        message: 'could not reach the indexer: it took too long',
      });
    }
  });

  it('rejects with the reason of the signal, and drops the connection', async () => {
    const controller = new AbortController();
    const reason = new Error('stopped');
    let closed: Promise<unknown> | undefined;
    const url = await serve((request) => {
      closed = new Promise((resolve) => request.on('close', resolve));
      controller.abort(reason);
    });
    await expect(client().get(url, controller)).rejects.toBe(reason);
    await closed;
  });

  it('says why it could not connect, without the address', async () => {
    const url = await serve(() => undefined);
    servers.pop()?.close();
    expect(await failure(client().get(`${url}/?apikey=${key}`))).toMatchObject({
      kind: 'unreachable',
      message: 'could not reach the indexer: ECONNREFUSED',
    });
  });
});

describe('statusError', () => {
  const answer = (status: number, headers: Record<string, string> = {}) =>
    statusError({ status, headers: new Headers(headers), body: new Uint8Array() });

  it.each([
    [401, 'auth'],
    [403, 'auth'],
    [404, 'not_found'],
    [429, 'rate_limited'],
    [400, 'bad_response'],
    [408, 'unreachable'],
    [503, 'unreachable'],
  ])('HTTP %i is %s', (status, kind) => {
    expect(answer(status)).toMatchObject({ kind, retryAfterSeconds: undefined });
  });

  it('is undefined for a success', () => {
    expect(answer(200)).toBeUndefined();
  });

  it('reads Retry-After as seconds or a date', () => {
    expect(answer(429, { 'retry-after': '120' })?.retryAfterSeconds).toBe(120);
    const date = new Date(Date.now() + 60_000).toUTCString();
    const seconds = answer(503, { 'retry-after': date })?.retryAfterSeconds;
    expect(seconds).toBeGreaterThan(55);
    expect(seconds).toBeLessThanOrEqual(60);
    expect(answer(429, { 'retry-after': 'soon' })?.retryAfterSeconds).toBeUndefined();
  });

  it('knows a Cloudflare challenge', () => {
    expect(answer(503, { 'cf-mitigated': 'challenge' })?.kind).toBe('auth');
  });
});

describe('decodeText', () => {
  const decode = (text: string, contentType = '') =>
    decodeText({
      status: 200,
      headers: new Headers({ 'content-type': contentType }),
      body: Buffer.from(text, 'latin1'),
    });

  it('uses the named encoding', () => {
    expect(decode('<?xml version="1.0" encoding="ISO-8859-1"?>é')).toContain('é');
    expect(decode('é', 'text/html; charset=windows-1252')).toBe('é');
    expect(decode('plain', 'text/html; charset=made-up')).toBe('plain');
  });
});
