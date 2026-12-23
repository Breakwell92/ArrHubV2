import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerEvent, ServerUpdate, UpdateInstall } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createUpdateFeature } from './index.js';
import { finishWithinMs, startWithinMs } from './installer.js';
import { isNewer } from './release.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const release = (version: string) => ({
  tag_name: version,
  html_url: `https://github.com/Breakwell92/ArrHubV2/releases/tag/${version}`,
  published_at: '2026-12-21T19:51:29Z',
  assets: [],
});

const start = async ({ version = '0.3.1-34-g90e28b8', setUp = true } = {}) => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-update-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  const dataDir = join(folder, 'data');
  const statusDir = join(folder, 'status');
  await mkdir(dataDir);
  if (setUp) await mkdir(statusDir);
  const clock = { now: Date.parse('2026-12-23T12:00:00Z') };
  const github = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(release('v0.4.0'))));
  const published: ServerEvent[] = [];
  const update = createUpdateFeature({
    fetch: github,
    version,
    statusDir,
    now: () => clock.now,
  });
  const server = await createTestApp({
    config: { dataDir },
    features: {
      update: (context) => {
        context.events.subscribe(({ event }) => published.push(event));
        return update(context);
      },
    },
  });
  cleanups.push(() => server.app.close());
  const call = async (method: 'GET' | 'POST', path = '', headers: object = asAdmin) => {
    const response = await server.app.inject({
      method,
      url: `/api/system/update${path}`,
      headers: { ...headers },
    });
    return { status: response.statusCode, body: response.json<ServerUpdate>() };
  };
  const report = (status: UpdateInstall) =>
    writeFile(join(statusDir, 'status.json'), JSON.stringify(status));
  const files = () => readdir(dataDir);
  return { ...server, call, github, published, report, clock, files };
};

describe('comparing versions', () => {
  it.each([
    ['v0.3.2', '0.3.1', true],
    ['v0.10.0', '0.9.9', true],
    ['v1.0.0', '0.9.9-3-gabcdef0', true],
    ['v0.3.1', '0.3.1', false],
    // Built from commits after v0.3.1.
    ['v0.3.1', '0.3.1-34-g90e28b8', false],
    ['v0.3.2', '0.3.1-34-g90e28b8', true],
    ['v0.3.0', '0.3.1', false],
    ['v0.4.0', '90e28b8', false],
    ['nightly', '0.3.1', false],
  ])('%s over %s: %s', (latest, running, newer) => {
    expect(isNewer(latest, running)).toBe(newer);
  });
});

describe('looking for a release', () => {
  it('finds one, says so once, and remembers it', async () => {
    const { call, published, github } = await start();
    expect((await call('GET')).body).toEqual({
      version: '0.3.1-34-g90e28b8',
      available: false,
      installer: { ok: true },
    });
    expect((await call('POST', '/check')).body).toMatchObject({
      available: true,
      latest: { version: 'v0.4.0', publishedAt: '2026-12-21T19:51:29Z' },
    });
    await call('POST', '/check');
    expect(published).toEqual([{ type: 'update_available', version: 'v0.4.0' }]);
    expect(github).toHaveBeenCalledTimes(2);
    expect((await call('GET')).body).toMatchObject({ available: true });
  });

  it('keeps what it found when GitHub fails, and says why', async () => {
    const { call, github } = await start();
    await call('POST', '/check');
    github.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect((await call('POST', '/check')).body).toMatchObject({
      available: true,
      checkError: "GitHub didn't answer",
    });
    github.mockResolvedValueOnce(new Response('', { status: 403 }));
    expect((await call('POST', '/check')).body.checkError).toBe('GitHub answered 403');
    github.mockResolvedValueOnce(Response.json({ tag_name: '../../etc' }));
    expect((await call('POST', '/check')).body.checkError).toContain('could not be read');
    expect((await call('POST', '/check')).body).not.toHaveProperty('checkError');
  });
});

describe('installing', () => {
  it('asks the updater, and follows it to the end', async () => {
    const { call, report, clock, files } = await start();
    await call('POST', '/check');
    const asked = await call('POST', '/install');
    expect(asked).toMatchObject({ status: 200, body: { install: { state: 'waiting' } } });
    expect(await files()).toEqual(['update-request']);
    expect((await call('POST', '/install')).status).toBe(409);

    clock.now += 2000;
    const at = new Date(clock.now).toISOString();
    await report({ state: 'installing', at, version: 'v0.4.0' });
    expect((await call('GET')).body.install).toMatchObject({ state: 'installing' });
    expect((await call('POST', '/install')).status).toBe(409);

    await report({ state: 'failed', at, version: 'v0.4.0', message: 'It went back to v0.3.1' });
    expect((await call('GET')).body.install?.message).toBe('It went back to v0.3.1');
    expect((await call('POST', '/install')).status).toBe(200);
  });

  it('gives up on an updater that never starts, or never ends', async () => {
    const { call, clock, report } = await start();
    await call('POST', '/check');
    await call('POST', '/install');
    clock.now += startWithinMs;
    expect((await call('GET')).body.install).toMatchObject({ state: 'failed' });

    await report({ state: 'downloading', at: new Date(clock.now).toISOString() });
    expect((await call('GET')).body.install).toMatchObject({ state: 'downloading' });
    clock.now += finishWithinMs + 1;
    expect((await call('GET')).body.install).toMatchObject({ state: 'failed' });
  });

  it('refuses when there is nothing newer, or it is not set up', async () => {
    const current = await start({ version: '0.4.0' });
    await current.call('POST', '/check');
    expect((await current.call('POST', '/install')).status).toBe(409);
    expect(await current.files()).toEqual([]);

    const without = await start({ setUp: false });
    const { body } = await without.call('POST', '/check');
    expect(body).toMatchObject({ available: true, installer: { ok: false } });
    expect((await without.call('POST', '/install')).status).toBe(409);
    expect(await without.files()).toEqual([]);
  });

  it('is for admins only', async () => {
    const { call, pairDevice, files } = await start();
    const { headers } = pairDevice(undefined, { role: 'member', canDownload: true });
    await call('POST', '/check');
    for (const [method, path] of [
      ['GET', ''],
      ['POST', '/check'],
      ['POST', '/install'],
    ] as const) {
      expect((await call(method, path, headers)).status).toBe(403);
      expect((await call(method, path, {})).status).toBe(401);
    }
    expect(await files()).toEqual([]);
  });
});
