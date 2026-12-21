import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SystemStatusSchema } from '@arrhub/contracts';
import type { AiStatus, CallOptions, SystemStatus } from '@arrhub/contracts';
import { FakeAiClient } from '@arrhub/contracts/fakes';
import type { Database } from '@arrhub/db';
import { ProbeMissingError } from '@arrhub/media-files';
import type { ProbeRunner } from '@arrhub/media-files';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature } from '../../app/feature.js';
import type { Registry } from '../../registry/registry.js';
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
  let registry: Registry | undefined;
  const server = await createTestApp({
    config: { dataDir },
    features: {
      ...features,
      system: (context) => {
        registry = context.registry;
        return features.system?.(context);
      },
    },
  });
  cleanups.push(() => server.app.close());
  if (!registry) throw new Error('the feature did not load');
  const get = async () => {
    const response = await server.app.inject({ url: '/api/system/status', headers: asAdmin });
    return { status: response.statusCode, body: response.json<SystemStatus>() };
  };
  return { ...server, registry, get };
};

/** Answers `getStatus` with one status, no matter what the answer would be. */
class StatusAiClient extends FakeAiClient {
  constructor(private readonly status: AiStatus) {
    super();
  }

  override getStatus(options?: CallOptions): Promise<AiStatus> {
    return this.respond('getStatus', [], options, () => this.status);
  }
}

const statusCalls = (client: FakeAiClient) =>
  client.calls.filter((call) => call.method === 'getStatus');

/** Saves the general AI settings, with the endpoints given. */
const saveAi = (database: Database, endpoints: object) =>
  database.ai.save({
    fallback: 'none',
    timeoutSeconds: 30,
    autoGrab: 'when_confident',
    autoPickClosest: true,
    ...endpoints,
  });

const localEndpoint = {
  protocol: 'openai',
  baseUrl: 'http://localhost:8000/v1',
  model: 'local-model',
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

describe('AI status', () => {
  const startSystem = async (options: Parameters<typeof createSystemFeature>[0] = {}) =>
    start(
      {
        system: createSystemFeature({
          version: '2.0.0',
          tools: { run: fakeRun().run },
          ...options,
        }),
      },
      await tempFolder(),
    );

  it('says no model is set up when there is no AI client', async () => {
    const { get } = await startSystem();
    expect((await get()).body.ai).toEqual({ inUse: 'none', message: 'No model is set up' });
  });

  it('says the local model is in use when the client answers locally', async () => {
    const { registry, get } = await startSystem();
    registry.ai = new FakeAiClient(() => ({ ok: true }));
    expect((await get()).body.ai).toEqual({ inUse: 'local' });
  });

  it('says the fallback is in use when the client answers from the frontier with a local model saved', async () => {
    const { database, registry, get } = await startSystem();
    saveAi(database, { local: localEndpoint });
    registry.ai = new StatusAiClient({
      reachable: true,
      endpoint: 'frontier',
      model: 'frontier-model',
    });
    expect((await get()).body.ai).toEqual({
      inUse: 'frontier',
      message: 'The local model did not answer, so the fallback model is in use',
    });
  });

  it('says no local model is set up when the client answers from the frontier without one saved', async () => {
    const { registry, get } = await startSystem();
    registry.ai = new StatusAiClient({
      reachable: true,
      endpoint: 'frontier',
      model: 'frontier-model',
    });
    expect((await get()).body.ai).toEqual({
      inUse: 'frontier',
      message: 'No local model is set up',
    });
  });

  it('passes the reason through when the client is not reachable', async () => {
    const { registry, get } = await startSystem();
    registry.ai = new StatusAiClient({
      reachable: false,
      reason: 'the local model is not running',
    });
    expect((await get()).body.ai).toEqual({
      inUse: 'none',
      message: 'the local model is not running',
    });
  });

  it('keeps one check for a minute, then checks again', async () => {
    let now = 0;
    const { registry, get } = await startSystem({ now: () => now });
    const client = new FakeAiClient(() => ({ ok: true }));
    registry.ai = client;
    await get();
    now = 59_999;
    await get();
    expect(statusCalls(client)).toHaveLength(1);
    now = 60_000;
    await get();
    expect(statusCalls(client)).toHaveLength(2);
  });

  it('drops the cached check when the client is replaced', async () => {
    const { registry, get } = await startSystem();
    const first = new FakeAiClient(() => ({ ok: true }));
    registry.ai = first;
    await get();
    const second = new FakeAiClient(() => ({ ok: true }));
    registry.ai = second;
    await get();
    expect(statusCalls(first)).toHaveLength(1);
    expect(statusCalls(second)).toHaveLength(1);
  });

  it('shares one check between requests that arrive together', async () => {
    const { registry, get } = await startSystem();
    let release: ((status: AiStatus) => void) | undefined;
    const pending = new Promise<AiStatus>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    registry.ai = {
      complete: () => Promise.reject(new Error('not used')),
      getStatus: () => {
        calls += 1;
        return pending;
      },
    };
    const requests = [get(), get(), get()];
    // The check has started by the time the requests have gone through the app.
    await expect.poll(() => calls).toBe(1);
    release?.({ reachable: true, endpoint: 'local', model: 'local-model' });
    for (const { body } of await Promise.all(requests)) expect(body.ai).toEqual({ inUse: 'local' });
    expect(calls).toBe(1);
  });

  it('says the check did not finish when it fails, and tries again', async () => {
    const { registry, get } = await startSystem();
    const client = new FakeAiClient(() => ({ ok: true }));
    client.fail('getStatus', new Error('connection refused'));
    registry.ai = client;
    expect((await get()).body.ai).toEqual({
      inUse: 'none',
      message: 'The AI check did not finish',
    });
    client.recover('getStatus');
    expect((await get()).body.ai).toEqual({ inUse: 'local' });
    expect(statusCalls(client)).toHaveLength(2);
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
