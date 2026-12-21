import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { IndexerIdSchema, PluginError } from '@arrhub/contracts';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { builtInDefinitions } from '../cardigann/builtin.js';
import { CardigannIndexer } from '../cardigann/cardigann.js';
import type { CardigannDefinition } from '../cardigann/definition.js';
import { PostClient } from '../cardigann/post.js';
import { HttpClient } from '../torznab/http.js';
import { TorznabIndexer } from '../torznab/torznab.js';
import { CloudflareGate, isChallenge } from './gate.js';

const indexerId = IndexerIdSchema.parse('123e4567-e89b-12d3-a456-426614174000');
const fixture = (path: string) => readFileSync(new URL(path, import.meta.url));
const browser = 'FakeBrowser/1.0';
const torrent = Buffer.from('d4:infod4:name1:aee');
const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }
});

let definitions: Map<string, CardigannDefinition>;
beforeAll(async () => {
  definitions = await builtInDefinitions();
});

type Handler = (request: IncomingMessage, body: string, response: ServerResponse) => void;

/** A server on this machine only. */
async function listen(handler: Handler): Promise<string> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      handler(request, Buffer.concat(chunks).toString('utf8'), response);
    });
  }).listen(0, '127.0.0.1');
  servers.push(server);
  await once(server, 'listening');
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

interface Hit {
  method: string;
  path: string;
  body: string;
  cleared: boolean;
}

/** The requests ArrHub sent, without those FlareSolverr's browser sent. */
const ours = (hits: (Hit & { browser: boolean })[]) => hits.filter(({ browser }) => !browser);

/**
 * A site behind Cloudflare: it challenges any request without the clearance cookie and the
 * browser's user agent. With `rejectCookies` it challenges every request.
 */
async function cloudflareSite({ rejectCookies = false } = {}) {
  const hits: (Hit & { browser: boolean })[] = [];
  const url = await listen((request, body, response) => {
    const path = request.url ?? '/';
    const cleared =
      !rejectCookies &&
      (request.headers.cookie ?? '').includes('cf_clearance=ok') &&
      request.headers['user-agent'] === browser;
    const fromBrowser = request.headers['x-browser'] === 'yes';
    hits.push({ method: request.method ?? 'GET', path, body, cleared, browser: fromBrowser });
    if (!cleared) {
      response.writeHead(403, { 'content-type': 'text/html', 'cf-mitigated': 'challenge' });
      response.end('<html><head><title>Just a moment...</title></head></html>');
    } else if (path.startsWith('/download/')) {
      response.writeHead(200, { 'content-type': 'application/x-bittorrent' });
      response.end(torrent);
    } else if (path.startsWith('/api')) {
      const caps = new URL(path, 'http://x').searchParams.get('t') === 'caps';
      const name = caps ? 'prowlarr-caps.xml' : 'animetosho.xml';
      response.writeHead(200, { 'content-type': 'application/rss+xml' });
      response.end(fixture(`../torznab/fixtures/${name}`));
    } else if (path.startsWith('/json')) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ got: body }));
    } else if (request.method === 'POST') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(`<html><body>posted ${body}</body></html>`);
    } else {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(fixture('../cardigann/fixtures/rutor.html'));
    }
  });
  return { url, hits };
}

interface Command {
  cmd: string;
  url: string;
  postData?: string;
}

/**
 * FlareSolverr: opens the page with the clearance a browser would get, and hands back the page,
 * the cookie and its user agent. `expires` is the cookie's end in seconds since 1970.
 */
async function fakeFlareSolverr({ expires = Date.now() / 1000 + 3600, cookies = true } = {}) {
  const commands: Command[] = [];
  const url = await listen((_, body, response) => {
    const command = JSON.parse(body) as Command;
    commands.push(command);
    const { hostname } = new URL(command.url);
    void fetch(command.url, {
      method: command.cmd === 'request.post' ? 'POST' : 'GET',
      headers: {
        cookie: 'cf_clearance=ok',
        'user-agent': browser,
        'x-browser': 'yes',
        ...(command.postData !== undefined && {
          'content-type': 'application/x-www-form-urlencoded',
        }),
      },
      body: command.postData ?? null,
    })
      .then(async (page) => {
        const solution = {
          url: command.url,
          status: page.status,
          response: await page.text(),
          cookies: cookies
            ? [
                { name: 'cf_clearance', value: 'ok', domain: `.${hostname}`, expires },
                { name: 'other', value: 'x', domain: 'elsewhere.test', expires },
              ]
            : [],
          userAgent: browser,
        };
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ status: 'ok', solution }));
      })
      .catch(() => response.destroy());
  });
  return { url, commands };
}

async function failure(promise: Promise<unknown>): Promise<PluginError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof PluginError)) throw new Error(`not a PluginError: ${String(error)}`);
  return error;
}

const film = { mediaType: 'film', kind: 'film', title: 'Big Buck Bunny', year: 2008 } as const;

function rutor(baseUrl: string, flareSolverrUrl?: () => string | undefined) {
  const definition = definitions.get('rutor');
  if (!definition) throw new Error('no rutor');
  return new CardigannIndexer({
    indexerId,
    definition,
    baseUrl,
    minIntervalMs: 0,
    flareSolverrUrl,
  });
}

// Each test makes several requests on this machine, which can be slow when it is busy.
describe('a Cardigann indexer behind Cloudflare', { timeout: 20_000 }, () => {
  it('searches through FlareSolverr, then reuses its cookies for searches and downloads', async () => {
    const site = await cloudflareSite();
    const solver = await fakeFlareSolverr();
    const indexer = rutor(site.url, () => solver.url);

    expect((await indexer.search(film)).length).toBeGreaterThan(0);
    expect(
      solver.commands.map(({ cmd, url }) => [cmd, url.startsWith(`${site.url}/search/`)]),
    ).toEqual([['request.get', true]]);

    expect(await indexer.fetchTorrent(`${site.url}/download/1`)).toEqual({
      kind: 'file',
      content: new Uint8Array(torrent),
    });
    expect((await indexer.search(film)).length).toBeGreaterThan(0);
    expect(solver.commands).toHaveLength(1);
    expect(
      ours(site.hits)
        .slice(-2)
        .every(({ cleared }) => cleared),
    ).toBe(true);
  });

  it('gets cookies at the home page for a download, and sends it again with them', async () => {
    const site = await cloudflareSite();
    const solver = await fakeFlareSolverr();
    const indexer = rutor(site.url, () => solver.url);
    const source = await indexer.fetchTorrent(`${site.url}/download/7`);
    expect(source.kind).toBe('file');
    expect(solver.commands).toEqual([
      { cmd: 'request.get', url: `${site.url}/`, maxTimeout: 60_000 },
    ]);
    expect(ours(site.hits).map(({ path, cleared }) => [path, cleared])).toEqual([
      ['/download/7', false],
      ['/download/7', true],
    ]);
  });

  it('goes back to FlareSolverr once the cookies have ended', async () => {
    const site = await cloudflareSite();
    const solver = await fakeFlareSolverr({ expires: Date.now() / 1000 - 60 });
    const indexer = rutor(site.url, () => solver.url);
    await indexer.search(film);
    await indexer.search(film);
    expect(solver.commands).toHaveLength(2);
    expect(ours(site.hits).every(({ cleared }) => !cleared)).toBe(true);
  });

  it('says what to set when FlareSolverr is needed', async () => {
    const site = await cloudflareSite();
    expect((await failure(rutor(site.url).search(film))).message).toBe(
      'Cloudflare blocked the request. Turn on FlareSolverr for this indexer',
    );
    const unset = rutor(site.url, () => undefined);
    expect(await failure(unset.fetchTorrent(`${site.url}/download/1`))).toMatchObject({
      kind: 'auth',
      message: 'Cloudflare blocked the request. Set the FlareSolverr address in Settings',
    });
  });

  it('fails plainly when the cookies do not get the download past', async () => {
    const site = await cloudflareSite({ rejectCookies: true });
    const solver = await fakeFlareSolverr();
    const indexer = rutor(site.url, () => solver.url);
    const error = await failure(indexer.fetchTorrent(`${site.url}/download/1`));
    expect(error).toMatchObject({
      kind: 'auth',
      message: 'FlareSolverr could not get past Cloudflare',
    });
    expect(error.message).not.toContain(site.url);
  });
});

describe('a Torznab indexer behind Cloudflare', { timeout: 20_000 }, () => {
  it('gets cookies through FlareSolverr without giving it the key, and keeps them', async () => {
    const site = await cloudflareSite();
    const solver = await fakeFlareSolverr();
    const indexer = new TorznabIndexer({
      indexerId,
      baseUrl: site.url,
      apiKey: 'k3y-of-mine',
      minIntervalMs: 0,
      flareSolverrUrl: () => solver.url,
    });
    const results = await indexer.search({ ...film, mediaType: 'anime' });
    expect(results.length).toBeGreaterThan(0);
    expect(solver.commands).toEqual([
      { cmd: 'request.get', url: `${site.url}/`, maxTimeout: 60_000 },
    ]);
    expect(ours(site.hits).map(({ cleared }) => cleared)).toEqual([false, true, true]);
    expect(await indexer.fetchTorrent(`${site.url}/download/2`)).toMatchObject({ kind: 'file' });
    expect(solver.commands).toHaveLength(1);
  });
});

describe('CloudflareGate', () => {
  it('posts a form through FlareSolverr', async () => {
    const site = await cloudflareSite();
    const solver = await fakeFlareSolverr();
    const gate = new CloudflareGate(() => solver.url);
    const post = new PostClient({ minIntervalMs: 0, timeoutMs: 5000, headersFor: gate.headersFor });
    const url = `${site.url}/search`;
    const form = { text: 'q=heat', contentType: 'application/x-www-form-urlencoded' };
    const answer = await gate.pass(url, () => post.post(url, form.text, form.contentType), {
      url,
      body: form,
    });
    expect(new TextDecoder().decode(answer.body)).toContain('posted q=heat');
    expect(solver.commands[0]).toMatchObject({ cmd: 'request.post', postData: 'q=heat' });
  });

  it('sends a JSON body again with the cookies, as FlareSolverr can only post a form', async () => {
    const site = await cloudflareSite();
    const solver = await fakeFlareSolverr();
    const gate = new CloudflareGate(() => solver.url);
    const post = new PostClient({ minIntervalMs: 0, timeoutMs: 5000, headersFor: gate.headersFor });
    const url = `${site.url}/json`;
    const send = () => post.post(url, '{"q":"heat"}', 'application/json');
    const answer = await gate.pass(url, send, undefined);
    expect(JSON.parse(new TextDecoder().decode(answer.body))).toEqual({ got: '{"q":"heat"}' });
    expect(solver.commands.map(({ url }) => url)).toEqual([`${site.url}/`]);
  });

  it('only sends the cookies to the host they are for', async () => {
    const site = await cloudflareSite();
    const solver = await fakeFlareSolverr();
    const gate = new CloudflareGate(() => solver.url);
    const http = new HttpClient({ minIntervalMs: 0, headersFor: gate.headersFor });
    const url = `${site.url}/page`;
    await gate.pass(url, () => http.get(url), undefined);
    expect(gate.headersFor(new URL(site.url))).toEqual({
      cookie: 'cf_clearance=ok',
      'user-agent': browser,
    });
    expect(gate.headersFor(new URL('http://localhost/'))).toBeUndefined();
  });

  it('fails when FlareSolverr gets no cookies', async () => {
    const site = await cloudflareSite();
    const solver = await fakeFlareSolverr({ cookies: false });
    const gate = new CloudflareGate(() => solver.url);
    const http = new HttpClient({ minIntervalMs: 0, headersFor: gate.headersFor });
    const url = `${site.url}/download/1`;
    expect((await failure(gate.pass(url, () => http.get(url), undefined))).message).toBe(
      'FlareSolverr could not get past Cloudflare',
    );
  });
});

describe('isChallenge', () => {
  const answer = (body: string, headers: Record<string, string> = {}) => ({
    status: 200,
    headers: new Headers(headers),
    body: new TextEncoder().encode(body),
  });
  const page = '<html><head><title>Just a moment...</title></head></html>';

  it('knows the header and the page, but not a feed or JSON that mentions it', () => {
    expect(isChallenge(answer('', { 'cf-mitigated': 'challenge' }))).toBe(true);
    expect(isChallenge(answer(page, { 'content-type': 'text/html' }))).toBe(true);
    expect(isChallenge(answer('<script src="/cdn-cgi/challenge-platform/h/b"></script>'))).toBe(
      true,
    );
    expect(isChallenge(answer(page, { 'content-type': 'application/rss+xml' }))).toBe(false);
    expect(isChallenge(answer(page, { 'content-type': 'application/json' }))).toBe(false);
    expect(isChallenge(answer('<html><title>Heat</title></html>'))).toBe(false);
  });
});
