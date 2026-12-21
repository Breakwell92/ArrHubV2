import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SystemStatusSchema } from '@arrhub/contracts';
import type { SystemStatus } from '@arrhub/contracts';
import { ProbeMissingError } from '@arrhub/media-files';
import type { ProbeRunner } from '@arrhub/media-files';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import settingsFeature from '../settings/index.js';
import { createSystemFeature } from './index.js';
import { createToolChecks } from './tools.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const tempFolder = async () => {
  const folder = await mkdtemp(join(tmpdir(), 'arrhub-system-'));
  cleanups.push(() => rm(folder, { recursive: true, force: true }));
  return folder;
};

/** Finds ffprobe but not ffmpeg. */
const fakeRun = () => {
  const calls: { command: string; args: readonly string[] }[] = [];
  const run: ProbeRunner = (command, args) => {
    calls.push({ command, args });
    return command.includes('ffmpeg')
      ? Promise.reject(new ProbeMissingError(`${command} was not found`))
      : Promise.resolve('ffprobe version 7.1');
  };
  return { run, calls };
};

const start = async (features: Record<string, Feature>, dataDir: string) => {
  const server = await createTestApp({ config: { dataDir }, features });
  cleanups.push(() => server.app.close());
  const get = async () => {
    const response = await server.app.inject({ url: '/api/system/status', headers: asAdmin });
    return { status: response.statusCode, body: response.json<SystemStatus>() };
  };
  return { ...server, get };
};

describe('system status', () => {
  it('gives the version, start, AI and the space on the data and media folders', async () => {
    const dataDir = await tempFolder();
    const media = await tempFolder();
    const { run, calls } = fakeRun();
    const { app, get, lines } = await start(
      {
        settings: settingsFeature,
        system: createSystemFeature({
          version: '2.0.0',
          tools: { run, commands: { ffmpeg: '/opt/ffmpeg', ffprobe: '/opt/ffprobe' } },
        }),
      },
      dataDir,
    );
    await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: asAdmin,
      payload: {
        mediaFolders: [
          { mediaType: 'film', path: media },
          { mediaType: 'anime', path: join(media, 'missing') },
        ],
      },
    });

    const { status, body } = await get();
    expect(status).toBe(200);
    expect(SystemStatusSchema.parse(body)).toEqual(body);
    expect(body).toMatchObject({
      version: '2.0.0',
      ai: { inUse: 'none', message: 'No model is set up' },
      tools: {
        ffmpeg: { ok: false, message: '/opt/ffmpeg was not found' },
        ffprobe: { ok: true },
      },
    });
    expect(Date.parse(body.startedAt)).toBeLessThanOrEqual(Date.now());
    expect(body).not.toHaveProperty('downloadClient');
    // A folder not made yet is left out.
    expect(body.disks.map(({ path }) => path)).toEqual([dataDir, media]);
    for (const disk of body.disks) {
      expect(disk.totalBytes).toBeGreaterThan(0);
      expect(disk.freeBytes).toBeLessThanOrEqual(disk.totalBytes);
    }

    expect(calls).toEqual([
      { command: '/opt/ffmpeg', args: ['-version'] },
      { command: '/opt/ffprobe', args: ['-version'] },
    ]);
    expect(lines.filter((line) => line.includes('/opt/ffmpeg was not found'))).toHaveLength(1);
    // Cached, and logged once.
    await get();
    expect(calls).toHaveLength(2);
    expect(lines.filter((line) => line.includes('/opt/ffmpeg was not found'))).toHaveLength(1);
  });

  it('reads the version from the server package', async () => {
    const { get } = await start(
      { system: createSystemFeature({ tools: { run: fakeRun().run } }) },
      await tempFolder(),
    );
    expect((await get()).body.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('adds the download client checks, and sends disk_space on a schedule', async () => {
    const dataDir = await tempFolder();
    const published: unknown[] = [];
    const system = createSystemFeature({ version: '2.0.0', tools: { run: fakeRun().run } });
    const { get } = await start(
      {
        'download-client': ({ app }) => {
          const fake = {
            status: () => ({
              downloadClient: { ok: true },
              vpn: { ok: false, message: 'wg0 is down' },
            }),
          };
          app.decorate('downloadClientChecks', fake as unknown as typeof app.downloadClientChecks);
        },
        system: async (context) => {
          context.events.subscribe(({ event }) => published.push(event));
          await system(context);
          // The job runs without waiting for its time.
          context.jobs.runNow('system.disk-space');
        },
      },
      dataDir,
    );
    expect((await get()).body).toMatchObject({
      downloadClient: { ok: true },
      vpn: { ok: false, message: 'wg0 is down' },
    });
    await expect.poll(() => published.length).toBe(1);
    expect(published[0]).toMatchObject({ type: 'disk_space', disks: [{ path: dataDir }] });
  });
});

describe('the Tailscale check', () => {
  it('is absent without an address, and asks the saved one otherwise', async () => {
    const asked: string[] = [];
    let answer = Response.json({ status: 'ok' });
    const fetch = (url: string | URL | Request) => {
      asked.push(url instanceof Request ? url.url : url.toString());
      return Promise.resolve(answer);
    };
    const { app, get } = await start(
      {
        settings: settingsFeature,
        system: createSystemFeature({
          version: '2.0.0',
          tools: { run: fakeRun().run },
          remote: { fetch, cacheMs: 0 },
        }),
      },
      await tempFolder(),
    );
    expect((await get()).body).not.toHaveProperty('tailscale');
    expect(asked).toEqual([]);

    await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: asAdmin,
      payload: { addresses: { tailscale: 'https://media.example.ts.net' } },
    });
    expect((await get()).body.tailscale).toEqual({ ok: true });
    expect(asked).toEqual(['https://media.example.ts.net/api/health']);
    answer = new Response('Bad gateway', { status: 502 });
    expect((await get()).body.tailscale).toEqual({
      ok: false,
      message: 'https://media.example.ts.net answered 502',
    });
  });
});

describe('tool checks', () => {
  it('checks again once the cache is old', async () => {
    let now = 0;
    const { run, calls } = fakeRun();
    const check = createToolChecks({
      run,
      now: () => now,
      cacheMs: 1_000,
      commands: { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },
    });
    expect(await check()).toEqual({
      ffmpeg: { ok: false, message: 'ffmpeg was not found' },
      ffprobe: { ok: true },
    });
    now = 999;
    await check();
    expect(calls).toHaveLength(2);
    now = 1_000;
    await check();
    expect(calls).toHaveLength(4);
  });

  it('says a tool failed when it runs but errors', async () => {
    const check = createToolChecks({
      run: () => Promise.reject(new Error('exit 1')),
      commands: { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },
    });
    expect(await check()).toEqual({
      ffmpeg: { ok: false, message: 'ffmpeg failed' },
      ffprobe: { ok: false, message: 'ffprobe failed' },
    });
  });
});
