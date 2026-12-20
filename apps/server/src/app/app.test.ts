import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  downloadClientRoutes,
  fileRoutes,
  indexerRoutes,
  languageRoutes,
  ProblemSchema,
  problemTypes,
  routes,
} from '@arrhub/contracts';
import type { Route } from '@arrhub/contracts';
import { createFakeMediaTypeModule, FakeIndexerProvider } from '@arrhub/contracts/fakes';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { asAdmin, createTestApp } from '../testing/app.js';
import events from '../routes/events/index.js';
import { defineFeature } from './feature.js';

const problemOf = (response: LightMyRequestResponse) => {
  expect(response.headers['content-type']).toContain('application/problem+json');
  const problem = ProblemSchema.parse(response.json());
  expect(problem.status).toBe(response.statusCode);
  return problem;
};
const id = '00000000-0000-4000-8000-000000000001';

describe('the server', () => {
  it('answers the health check without a token', async () => {
    const { app } = await createTestApp();
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('serves the OpenAPI document to whoever is signed in', async () => {
    const { app } = await createTestApp();
    expect((await app.inject('/api/openapi.json')).statusCode).toBe(401);
    const response = await app.inject({ url: '/api/openapi.json', headers: asAdmin });
    expect(response.json()).toMatchObject({ openapi: '3.1.0', info: { title: 'ArrHub' } });
  });

  it('has every route of the contract, behind the auth it asks for', async () => {
    const { app } = await createTestApp({ features: {} });
    for (const route of Object.values(routes).flatMap((group) => Object.values<Route>(group))) {
      const url = route.path.replace(/:\w+/g, id);
      const { method, auth } = route;
      const anonymous = await app.inject({ method, url });
      expect([url, problemOf(anonymous).status]).toEqual([url, auth === 'none' ? 501 : 401]);
      const admin = await app.inject({ method, url, headers: asAdmin });
      expect([url, problemOf(admin).status]).toEqual([url, auth === 'signed' ? 401 : 501]);
    }
  });

  it.each(['/api', '/api/', '/api/nothing', '/API/nothing', '/api/health/', '/api/%zz'])(
    'answers %s with a problem',
    async (url) => {
      const { app } = await createTestApp();
      const response = await app.inject({ url, headers: { accept: 'text/html' } });
      expect(problemOf(response).status).toBe(url.includes('%zz') ? 400 : 404);
    },
  );

  it('logs a request without its query', async () => {
    const { app, lines } = await createTestApp();
    await app.inject({ url: '/api/library?text=private', headers: asAdmin });
    const entry = JSON.parse(lines.at(-1) ?? '') as object;
    expect(entry).toMatchObject({
      msg: 'request',
      req: { method: 'GET', path: '/api/library' },
      // The library refuses a query it doesn't know.
      res: { statusCode: 400 },
    });
    expect(lines.join('')).not.toMatch(/private|test-admin-token/);
  });
});

describe('a contract route', () => {
  it('gets parsed input, and answers with the status of the contract', async () => {
    const seen: unknown[] = [];
    const { app } = await createTestApp({
      features: {
        language: defineFeature(({ route }) => {
          route(languageRoutes.recheckTitle).handle(({ params }, request) => {
            seen.push(params, request.caller);
          });
        }),
        indexers: defineFeature(({ route }) => {
          route(indexerRoutes.list).handle(({ query }) => {
            seen.push(query);
            return { items: [], total: 0 };
          });
        }),
      },
    });
    const recheck = await app.inject({
      method: 'POST',
      url: `/api/language/titles/${id}/recheck`,
      headers: asAdmin,
    });
    expect([recheck.statusCode, recheck.body]).toEqual([202, '']);
    await app.inject({ url: '/api/indexers?page=2', headers: asAdmin });
    expect(seen).toEqual([
      { titleId: id },
      { kind: 'admin' },
      expect.objectContaining({ page: 2, pageSize: 50 }),
    ]);
  });

  const update = defineFeature(({ route }) => {
    route(downloadClientRoutes.update).handle(() => ({ hasPassword: false, categories: {} }));
  });

  it('refuses input that breaks the contract', async () => {
    const { app } = await createTestApp({ features: { update } });
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/download-client',
      headers: asAdmin,
      payload: { baseUrl: 'nonsense', extra: 'hunter2' },
    });
    const problem = problemOf(response);
    expect(problem).toMatchObject({ status: 400, type: problemTypes.validationFailed });
    expect(problem.errors?.map(({ path }) => path).sort()).toEqual(['body', 'body.baseUrl']);
  });

  it.each([
    ['a missing body', undefined, 'application/json', 400],
    ['broken JSON', '{"baseUrl":', 'application/json', 400],
    ['another content type', '<a/>', 'application/xml', 415],
  ])('refuses %s', async (_, payload, contentType, status) => {
    const { app } = await createTestApp({ features: { update } });
    const response = await app.inject({
      method: 'PATCH',
      url: '/api/download-client',
      headers: { ...asAdmin, 'content-type': contentType },
      ...(payload !== undefined && { payload }),
    });
    expect(problemOf(response).status).toBe(status);
  });

  it('never sends output that breaks the contract, and logs where it did', async () => {
    const { app, lines } = await createTestApp({
      features: {
        leaky: defineFeature(({ route }) => {
          const stored = { hasPassword: true, categories: {}, password: 'hunter2' };
          route(downloadClientRoutes.get).handle(() => stored);
        }),
      },
    });
    const response = await app.inject({ url: '/api/download-client', headers: asAdmin });
    expect(problemOf(response)).toEqual({
      type: 'about:blank',
      title: 'Something went wrong',
      status: 500,
    });
    const log = lines.join('');
    expect(log).toContain('GET /api/download-client broke its contract');
    expect(log).not.toContain('hunter2');
  });

  it('hides the reason when a handler fails, even one with a status of its own', async () => {
    const { app, lines } = await createTestApp({
      features: {
        broken: defineFeature(({ route }) => {
          route(downloadClientRoutes.get).handle(() => {
            throw Object.assign(new Error('table missing'), { statusCode: 404, code: 'E_HTTP' });
          });
        }),
      },
    });
    const response = await app.inject({ url: '/api/download-client', headers: asAdmin });
    expect(problemOf(response).status).toBe(500);
    expect(response.body).not.toContain('table missing');
    expect(lines.join('')).toContain('table missing');
  });

  it('sends a body that is not JSON itself', async () => {
    const { app } = await createTestApp({
      features: {
        files: defineFeature(({ route, auth }) => {
          auth.setSignedVerifier(() => true);
          route(fileRoutes.stream).handle((_input, _request, reply) =>
            reply.code(206).type('application/octet-stream').send(Buffer.from('part')),
          );
        }),
      },
    });
    const response = await app.inject(`/api/files/${id}/stream?signature=x`);
    expect([response.statusCode, response.body]).toEqual([206, 'part']);
  });
});

describe('features', () => {
  it('reach modules of other features through the registry, whichever loads first', async () => {
    const { app } = await createTestApp({
      features: {
        first: defineFeature(({ app, registry }) => {
          app.get('/api/test', () => ({
            media: registry.mediaTypes.list().map((module) => module.id),
            indexers: registry.indexers.list().length,
          }));
        }),
        second: defineFeature(({ registry }) => {
          registry.mediaTypes.register(createFakeMediaTypeModule());
          registry.indexers.register(new FakeIndexerProvider());
        }),
      },
    });
    const response = await app.inject({ url: '/api/test', headers: asAdmin });
    expect(response.json()).toEqual({ media: ['film'], indexers: 1 });
  });

  it('can not both implement one route', async () => {
    const health = defineFeature(({ route }) => {
      route(routes.system.health).handle(() => ({ status: 'ok' }));
    });
    await expect(createTestApp({ features: { one: health, two: health } })).rejects.toThrow(
      /already declared/,
    );
  });

  it('run their jobs only once the server listens, and not after it closes', async () => {
    let runs = 0;
    let stopped = false;
    const { app } = await createTestApp({
      features: {
        job: defineFeature(({ jobs }) => {
          jobs.once({
            name: 'test.once',
            run: ({ signal }) =>
              new Promise<void>((resolve) => {
                runs += 1;
                signal.addEventListener('abort', () => {
                  stopped = true;
                  resolve();
                });
              }),
          });
        }),
      },
    });
    await app.ready();
    expect(runs).toBe(0);
    await app.listen({ host: '127.0.0.1', port: 0 });
    await expect.poll(() => runs).toBe(1);
    await app.close();
    expect(stopped).toBe(true);
  });
});

describe('the web UI', () => {
  let webDir: string;
  beforeEach(() => {
    webDir = mkdtempSync(join(tmpdir(), 'arrhub-web-'));
  });
  afterEach(() => {
    rmSync(webDir, { recursive: true });
  });
  const build = () => {
    mkdirSync(join(webDir, 'assets'));
    writeFileSync(join(webDir, 'index.html'), '<title>ArrHub</title>');
    writeFileSync(join(webDir, 'assets', 'app-1a2b.js'), 'run()');
    writeFileSync(join(webDir, '.env'), 'hidden');
  };

  it('is a 404 until it is built, and then needs no restart', async () => {
    const { app } = await createTestApp({ config: { webDir } });
    expect(problemOf(await app.inject('/')).status).toBe(404);
    build();
    expect((await app.inject('/')).body).toBe('<title>ArrHub</title>');
  });

  it('serves files, and the page for every path the UI may know', async () => {
    build();
    const { app } = await createTestApp({ config: { webDir } });
    const script = await app.inject('/assets/app-1a2b.js');
    expect(script.body).toBe('run()');
    expect(script.headers['content-type']).toContain('javascript');
    expect(script.headers['cache-control']).toContain('immutable');
    for (const url of ['/', '/index.html', '/library/film?sort=year', '/apiary']) {
      const page = await app.inject({ url, headers: { accept: 'text/html' } });
      expect([url, page.statusCode, page.body]).toEqual([url, 200, '<title>ArrHub</title>']);
      expect(page.headers['content-type']).toContain('text/html');
      expect(page.headers['cache-control']).toBe('no-cache');
    }
  });

  it('never answers with the page for anything else', async () => {
    build();
    const { app } = await createTestApp({ config: { webDir } });
    const missing = await app.inject('/assets/old-9z.js');
    expect(problemOf(missing).status).toBe(404);
    expect(missing.headers['cache-control']).toBeUndefined();
    expect((await app.inject('/.env')).body).not.toContain('hidden');
    expect(problemOf(await app.inject({ method: 'POST', url: '/library' })).status).toBe(404);
    for (const url of ['/api', '/api/nothing', '/%61pi/nothing', '/API/nothing']) {
      const response = await app.inject({ url, headers: { accept: 'text/html' } });
      expect([url, problemOf(response).status]).toEqual([url, 404]);
    }
  });

  it.each(['/../secret.txt', '/..%2fsecret.txt', '/assets/..%5c..%5csecret.txt'])(
    'does not leave its folder for %s',
    async (url) => {
      build();
      const { app } = await createTestApp({ config: { webDir: join(webDir, 'assets') } });
      writeFileSync(join(webDir, 'assets', 'index.html'), 'page');
      writeFileSync(join(webDir, 'secret.txt'), 'hidden');
      const response = await app.inject(url);
      expect(response.body).not.toContain('hidden');
      expect(response.statusCode).toBeGreaterThanOrEqual(400);
    },
  );
});

describe('a server without an admin token', () => {
  const open = { adminToken: undefined };
  const whoami = defineFeature(({ app }) => {
    app.get('/api/whoami', ({ caller }) => caller);
  });

  it('lets anyone in, as the admin', async () => {
    const { app } = await createTestApp({ config: open, features: { whoami } });
    expect((await app.inject('/api/whoami')).json()).toEqual({ kind: 'admin' });
    const sent = await app.inject({ url: '/api/whoami', headers: asAdmin });
    expect(sent.json()).toEqual({ kind: 'admin' });
  });

  it('still checks every signed link', async () => {
    const { app } = await createTestApp({ config: open, features: {} });
    for (const route of Object.values(routes).flatMap((group) => Object.values<Route>(group))) {
      const url = route.path.replace(/:\w+/g, id);
      const { method, auth } = route;
      const response = await app.inject({ method, url });
      expect([url, problemOf(response).status]).toEqual([url, auth === 'signed' ? 401 : 501]);
    }
    const files = defineFeature(({ route, auth }) => {
      auth.setSignedVerifier((request) => request.url.endsWith('signature=good'));
      route(fileRoutes.stream).handle((_input, _request, reply) => reply.send('bytes'));
    });
    const signed = await createTestApp({ config: open, features: { files } });
    const link = `/api/files/${id}/stream?signature=`;
    expect((await signed.app.inject(`${link}good`)).statusCode).toBe(200);
    expect((await signed.app.inject(`${link}bad`)).statusCode).toBe(401);
  });

  it('opens the event stream without a token', async () => {
    const { app } = await createTestApp({ config: open, features: { events } });
    const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
    const controller = new AbortController();
    try {
      const response = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
    } finally {
      controller.abort();
      await app.close();
    }
  });
});
