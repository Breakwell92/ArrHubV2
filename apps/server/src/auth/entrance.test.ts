import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routes } from '@arrhub/contracts';
import type { Invite, Member, Route, Session } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminToken, asAdmin, createTestApp } from '../testing/app.js';
import { openFamilyEntrance } from './entrance.js';

// These go through every route or hash passwords, which takes a while on a busy computer.
vi.setConfig({ testTimeout: 30_000 });

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** The whole server, with the family entrance on a real port. Open at home unless told. */
const start = async (config: { adminToken?: string | undefined; mediaRoots?: string[] } = {}) => {
  const server = await createTestApp({
    config: { adminToken: undefined, defaultIndexers: false, ...config },
  });
  const { port } = await openFamilyEntrance(server.app, { host: '127.0.0.1', port: 0 });
  closers.push(() => server.app.close());

  /** From outside, as Caddy would pass it on. */
  const outside = (
    method: string,
    path: string,
    {
      headers = {},
      body,
      from = '203.0.113.7',
    }: { headers?: object; body?: object; from?: string } = {},
  ) =>
    new Promise<Answer>((resolve, reject) => {
      const sent = httpRequest(
        {
          port,
          method,
          path,
          headers: {
            'x-forwarded-for': from,
            'x-forwarded-proto': 'https',
            ...(body && { 'content-type': 'application/json' }),
            ...headers,
          },
        },
        (response) => {
          const chunks: Buffer[] = [];
          const done = () => {
            resolve({
              status: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(chunks).toString(),
            });
          };
          // An event stream never ends by itself.
          if (response.headers['content-type'] === 'text/event-stream') {
            done();
            response.destroy();
            return;
          }
          response.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', done);
        },
      );
      sent.on('error', reject);
      sent.end(body && JSON.stringify(body));
    });

  const add = async (role: Member['role'], name = 'Sam', canDownload = true) => {
    const member = (
      await server.app.inject({
        method: 'POST',
        url: '/api/members',
        payload: { name, role, canDownload },
        headers: asAdmin,
      })
    ).json<Member>();
    const invite = (
      await server.app.inject({
        method: 'POST',
        url: `/api/members/${member.id}/invites`,
        payload: { lifetime: '10_minutes' },
        headers: asAdmin,
      })
    ).json<Invite>();
    return { member, secret: invite.secret };
  };
  const password = 'correct horse';
  const accept = (secret: string) =>
    outside('POST', '/api/invites/accept', {
      body: { secret, password, device: { name: 'Phone' } },
    });
  const cookieOf = ({ headers }: Answer) => headers['set-cookie']?.[0]?.split(';')[0] ?? '';
  /** Someone who has used their invite, and the headers their browser sends. */
  const join = async (role: Member['role'], name?: string, canDownload?: boolean) => {
    const { member, secret } = await add(role, name, canDownload);
    return { member, headers: { cookie: cookieOf(await accept(secret)) } };
  };
  return { ...server, outside, add, accept, join, cookieOf, password };
};

const all = Object.values(routes).flatMap((group) => Object.values<Route>(group));
const pathOf = ({ path }: Route) => path.replace(/:\w+/g, '00000000-0000-4000-8000-000000000001');

describe('the family entrance', () => {
  it('refuses a stranger every route but signing in, on a server that is open at home', async () => {
    const { app, outside } = await start();
    expect((await app.inject('/api/settings')).statusCode).toBe(200);
    for (const route of all) {
      const { status } = await outside(route.method, pathOf(route));
      const name = `${route.method} ${route.path} ${String(status)}`;
      if (route.access === undefined) expect(name).toMatch(/ 404$/);
      else if (route.access !== 'anyone') {
        // A link without a signature may fail its check of the query only after this one.
        expect(name).toMatch(/ 401$/);
      }
    }
  });

  it.each([undefined, adminToken])(
    'has no route for admins, for a member or whoever sends a token (admin token: %s)',
    async (token) => {
      const { outside, join } = await start({ adminToken: token });
      const { headers } = await join('member');
      const both = { ...headers, ...asAdmin };
      for (const route of all.filter(({ access }) => access === undefined)) {
        for (const sent of [headers, asAdmin, both]) {
          const { status } = await outside(route.method, pathOf(route), { headers: sent });
          expect(`${route.method} ${route.path} ${String(status)}`).toMatch(/ 404$/);
        }
      }
    },
  );

  it('lets a person signed in as an admin do what admins do, until they are not one', async () => {
    const { app, outside, join } = await start({ adminToken });
    const { member, headers } = await join('admin');
    const settings = async (extra = {}) =>
      (await outside('GET', '/api/settings', { headers: { ...headers, ...extra } })).status;
    expect(await settings()).toBe(200);
    const patch = (extra = {}) =>
      outside('PATCH', '/api/settings', { headers: { ...headers, ...extra }, body: {} });
    expect((await patch()).status).toBe(200);
    // Another site can't use their cookie.
    expect((await patch({ 'sec-fetch-site': 'cross-site' })).status).toBe(404);
    // Nor does being an admin open MCP.
    expect((await outside('POST', '/mcp', { headers })).status).toBe(404);
    const url = `/api/members/${member.id}`;
    await app.inject({ method: 'PATCH', url, payload: { role: 'member' }, headers: asAdmin });
    expect(await settings()).toBe(404);
    await app.inject({ method: 'PATCH', url, payload: { role: 'admin' }, headers: asAdmin });
    expect(await settings()).toBe(200);
    await outside('DELETE', '/api/session', { headers });
    expect(await settings()).toBe(404);
  });

  it('lets members in everywhere else, and tells the app who is an admin', async () => {
    const { outside, join } = await start();
    const member = await join('member', 'Sam');
    const admin = await join('admin', 'Alex');
    for (const route of all.filter(
      ({ access, auth }) => access === 'member' && auth === 'device',
    )) {
      if (route.path === '/api/events') continue;
      const { status } = await outside(route.method, pathOf(route), { headers: member.headers });
      expect([401, 403], route.path).not.toContain(status);
    }
    const session = await outside('GET', '/api/session', { headers: admin.headers });
    expect(JSON.parse(session.body)).toMatchObject({ role: 'admin', member: { role: 'admin' } });
  });

  it('lets a member change and delete titles, without choosing or seeing folders', async () => {
    const { outside, join, database } = await start();
    const { headers } = await join('member');
    const title = database.titles.create({
      mediaType: 'film',
      title: 'Alien',
      alternativeTitles: [],
      externalIds: { tmdb: '348' },
      monitored: true,
      waitForMatch: false,
      rootFolder: '/mnt/secret-place',
    });
    const url = `/api/library/${title.id}`;
    const changed = await outside('PATCH', url, { headers, body: { monitored: false } });
    expect(changed.status).toBe(200);
    expect(JSON.parse(changed.body)).toMatchObject({ title: 'Alien', monitored: false });
    expect(changed.body).not.toContain('secret-place');
    const moved = await outside('PATCH', url, { headers, body: { folder: '/mnt/elsewhere' } });
    expect(moved.status).toBe(400);
    const chosen = {
      mediaType: 'film',
      externalIds: { tmdb: '1' },
      rootFolder: '/mnt/elsewhere',
    };
    expect((await outside('POST', '/api/library', { headers, body: chosen })).status).toBe(400);
    expect((await outside('DELETE', `${url}?deleteFiles=true`, { headers })).status).toBe(204);
    expect(database.titles.get(title.id)).toBeUndefined();
  });

  it('takes no admin token, and has no MCP or API description', async () => {
    const { outside } = await start({ adminToken });
    expect((await outside('GET', '/api/library', { headers: asAdmin })).status).toBe(401);
    for (const path of ['/mcp', '/api/mcp', '/api/openapi.json']) {
      for (const method of ['GET', 'POST']) {
        const { status, body } = await outside(method, path, { headers: asAdmin });
        expect(`${method} ${path} ${String(status)} ${body.slice(0, 20)}`).toContain(' 404 ');
      }
    }
  });

  it('is not fooled by headers or odd spellings of a path', async () => {
    const { outside } = await start();
    const headers = { 'x-forwarded-for': '127.0.0.1', host: 'localhost:4848' };
    for (const path of [
      '/api/settings',
      '/api/%73ettings',
      '//api/settings',
      '/api/settings/',
      '/api/x/../settings',
      '/API/settings',
    ]) {
      expect((await outside('GET', path, { headers })).status, path).toBe(404);
    }
  });

  it('sends its headers with every answer', async () => {
    const { outside } = await start();
    for (const path of ['/api/health', '/api/settings', '/']) {
      const { headers } = await outside('GET', path);
      expect(headers).toMatchObject({
        'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
      });
      expect(headers['content-security-policy']).toContain("default-src 'self'");
    }
  });
});

describe('signing in', () => {
  it('lets an invite work once, with a cookie scripts and other sites cannot use', async () => {
    const { outside, add, accept, cookieOf } = await start();
    const { secret, member } = await add('member');
    const read = await outside('POST', '/api/invites/read', { body: { secret } });
    expect(JSON.parse(read.body)).toMatchObject({ name: 'Sam' });
    const [first, second] = await Promise.all([accept(secret), accept(secret)]);
    expect([first.status, second.status].sort()).toEqual([201, 404]);
    const accepted = first.status === 201 ? first : second;
    expect(accepted.headers['set-cookie']?.[0]).toMatch(
      /^arrhub_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=15552000; Secure$/,
    );
    const session = JSON.parse(accepted.body) as Session;
    expect(session).toMatchObject({ role: 'member', canDownload: true, member: { id: member.id } });
    expect(accepted.body).not.toContain(cookieOf(accepted).split('=')[1]);

    const cookie = cookieOf(accepted);
    const crossSite = { cookie, 'sec-fetch-site': 'cross-site' };
    const id = '00000000-0000-4000-8000-000000000001';
    const links = `/api/files/${id}/links`;
    expect((await outside('POST', links, { headers: crossSite })).status).toBe(401);
    expect((await outside('POST', links, { headers: { cookie } })).status).toBe(404);
  });

  it('refuses an expired or replaced invite, and never stores a secret or password', async () => {
    const { app, add, accept, database, lines, password } = await start();
    const { secret, member } = await add('member');
    const again = await app.inject({
      method: 'POST',
      url: `/api/members/${member.id}/invites`,
      payload: { lifetime: '1_day' },
    });
    expect((await accept(secret)).status).toBe(404);
    const { secret: latest } = again.json<Invite>();
    expect((await accept(latest)).status).toBe(201);
    expect(database.members.findPassword('SAM')?.passwordHash).toMatch(/^scrypt\$65536\$8\$2\$/);
    const log = lines.join('');
    for (const value of [secret, latest, password]) expect(log).not.toContain(value);
  });

  it('signs in by name in any case, and out again', async () => {
    const { outside, join, cookieOf, password } = await start();
    await join('member');
    const signIn = (name: string, tried: string) =>
      outside('POST', '/api/session', { body: { name, password: tried, device: { name: 'TV' } } });
    expect((await signIn('Sam', 'wrong password')).body).toBe(
      (await signIn('Nobody', password)).body,
    );
    const signedIn = await signIn(' sAM ', password);
    expect(signedIn.status).toBe(201);
    const headers = { cookie: cookieOf(signedIn) };
    expect((await outside('GET', '/api/session', { headers })).status).toBe(200);
    expect((await outside('DELETE', '/api/session', { headers })).status).toBe(204);
    expect((await outside('GET', '/api/session', { headers })).status).toBe(401);
  });

  it('makes a guesser wait, whatever addresses they claim, and nobody else', async () => {
    const { outside, join, password } = await start();
    await join('member');
    const signIn = (tried: string, from: string) =>
      outside('POST', '/api/session', {
        from,
        body: { name: 'Sam', password: tried, device: { name: 'x' } },
      });
    const statuses: number[] = [];
    for (let guess = 0; guess < 6; guess += 1) {
      statuses.push(
        (await signIn('wrong password', `10.0.0.${String(guess)}, 198.51.100.9`)).status,
      );
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    const blocked = await signIn(password, '198.51.100.9');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await signIn(password, '203.0.113.50')).status).toBe(201);
    // Each try hashes a password, which is slow on purpose.
  });

  it('plays an album for everyone, but saves it only for those who may download', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'arrhub-entrance-'));
    closers.push(() => rm(folder, { recursive: true, force: true }));
    const path = join(folder, '01 - Song.flac');
    await writeFile(path, 'song');
    const { app, database, outside, join: joinAs } = await start({ mediaRoots: [folder] });
    const { member, headers } = await joinAs('member');
    const { id: titleId } = database.titles.create({
      title: 'Static Bloom',
      mediaType: 'music',
      externalIds: { musicbrainz: 'b1392450-e666-3926-a536-22c65f834433' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    });
    const file = database.files.create({ titleId, episodeIds: [], path, sizeBytes: 4 });
    const linksTo = async (target: string) => {
      const answer = await outside('POST', `/api/files/${target}/links`, { headers });
      expect(answer.status).toBe(201);
      return JSON.parse(answer.body) as { streamUrl: string; downloadUrl: string };
    };
    const { downloadUrl } = await linksTo(`albums/${titleId}`);
    const { streamUrl } = await linksTo(file.id);
    const status = async (url: string) => (await outside('GET', url)).status;
    expect([await status(downloadUrl), await status(streamUrl)]).toEqual([200, 200]);
    await app.inject({
      method: 'PATCH',
      url: `/api/members/${member.id}`,
      payload: { canDownload: false },
    });
    expect([await status(downloadUrl), await status(streamUrl)]).toEqual([401, 200]);
  });

  it('makes everyone wait who guesses at one admin from many addresses', async () => {
    const { outside, join } = await start();
    await join('admin', 'Alex');
    const statuses: number[] = [];
    for (let guess = 0; guess < 21; guess += 1) {
      const { status } = await outside('POST', '/api/session', {
        from: `198.51.100.${String(guess)}`,
        body: { name: 'alex', password: 'wrong password', device: { name: 'x' } },
      });
      statuses.push(status);
    }
    expect(statuses.slice(0, 20)).toEqual(Array.from({ length: 20 }, () => 401));
    expect(statuses[20]).toBe(429);
  }, 60_000);

  it("saves a game's ZIP only for those who may download", async () => {
    const folder = await mkdtemp(join(tmpdir(), 'arrhub-entrance-'));
    closers.push(() => rm(folder, { recursive: true, force: true }));
    const { app, database, outside, join: joinAs } = await start({ mediaRoots: [folder] });
    const { member, headers } = await joinAs('member');
    const { id: titleId } = database.titles.create({
      title: 'Game 900101',
      mediaType: 'game',
      externalIds: { igdb: '900101' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    });
    await mkdir(join(folder, 'Windows', 'Starfall'), { recursive: true });
    for (const name of ['setup.exe', 'setup.bin']) {
      const path = join(folder, 'Windows', 'Starfall', name);
      await writeFile(path, 'game');
      database.files.create({ titleId, episodeIds: [], path, sizeBytes: 4 });
    }
    const answer = await outside('POST', `/api/files/games/${titleId}/windows/links`, { headers });
    expect(answer.status).toBe(201);
    const { downloadUrl } = JSON.parse(answer.body) as { downloadUrl: string };
    expect(downloadUrl).toContain(`/games/${titleId}/windows/download?`);
    expect((await outside('GET', downloadUrl)).status).toBe(200);
    await app.inject({
      method: 'PATCH',
      url: `/api/members/${member.id}`,
      payload: { canDownload: false },
    });
    expect((await outside('GET', downloadUrl)).status).toBe(401);
  });

  it('acts at once on a new role and a removed person', async () => {
    const { app, outside, join } = await start();
    const { member, headers } = await join('member');
    const info = '/api/files/00000000-0000-4000-8000-000000000001/info';
    const status = async (path = info) => (await outside('GET', path, { headers })).status;
    expect(await status()).toBe(404);
    const url = `/api/members/${member.id}`;
    const settings = async () => (await app.inject({ url: '/api/settings', headers })).statusCode;
    expect(await settings()).toBe(403);
    await app.inject({ method: 'PATCH', url, payload: { role: 'admin' } });
    expect(await settings()).toBe(200);
    await app.inject({ method: 'DELETE', url });
    expect(await status('/api/session')).toBe(401);
  });
});

describe('at home', () => {
  it('stays open without an admin token, but keeps a signed-in person to their role', async () => {
    const { app, join } = await start();
    expect((await app.inject('/api/session')).json()).toEqual({ role: 'admin', canDownload: true });
    const { headers } = await join('member');
    expect((await app.inject({ url: '/api/library', headers })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/settings', headers })).statusCode).toBe(403);
  });
});
