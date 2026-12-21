import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ImportResultIdSchema, InfoHashSchema, PluginError } from '@arrhub/contracts';
import type {
  AttentionEntry,
  CleanupList,
  DownloadItem,
  HealthSummary,
  IndexerHealth,
  IndexerHealthEntry,
  ServerEvent,
  TitleId,
} from '@arrhub/contracts';
import { FakeDownloadClient, FakeIndexerProvider } from '@arrhub/contracts/fakes';
import type { Database } from '@arrhub/db';
import { HealthRecordingProvider, HealthTracker } from '@arrhub/indexers';
import { grabTag } from '@arrhub/search';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import attentionFeature from '../attention/index.js';
import settingsFeature from '../settings/index.js';
import systemFeature from '../system/index.js';
import healthFeature from './index.js';

const closers: (() => unknown)[] = [];

interface Answer<Body = unknown> {
  status: number;
  body: Body;
}
let temp: string;

beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'arrhub-health-'));
});

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  await rm(temp, { recursive: true, force: true });
});

const start = async (
  features: Record<string, (context: FeatureContext) => void | Promise<void>>,
  config: Record<string, unknown> = {},
) => {
  const test = await createTestApp({
    features: { health: healthFeature, attention: attentionFeature, ...features },
    config: { defaultIndexers: false, ...config },
  });
  closers.push(() => test.app.close());
  await test.app.ready();
  const get = async (url: string): Promise<Answer> => {
    const response = await test.app.inject({ url, headers: asAdmin });
    return { status: response.statusCode, body: response.json() };
  };
  const send = async (method: 'POST' | 'PATCH', url: string, payload: object): Promise<Answer> => {
    const response = await test.app.inject({ method, url, headers: asAdmin, payload });
    return { status: response.statusCode, body: response.json() };
  };
  const open = async (kind: string) =>
    (
      (await get(`/api/attention?resolved=false&kind=${kind}`)) as Answer<{
        items: AttentionEntry[];
      }>
    ).body.items;
  return { ...test, get, send, open };
};

it("lets a page from the server's other address read the health check, and no one else", async () => {
  const { app } = await createTestApp({
    features: { health: healthFeature, settings: settingsFeature },
  });
  closers.push(() => app.close());
  await app.inject({
    method: 'PATCH',
    url: '/api/settings',
    headers: asAdmin,
    payload: {
      addresses: { lan: 'http://192.168.1.10:4848', tailscale: 'https://media.example.ts.net' },
    },
  });
  const ask = (origin: string) => app.inject({ url: '/api/health', headers: { origin } });

  const fromLan = await ask('http://192.168.1.10:4848');
  expect(fromLan.statusCode).toBe(200);
  expect(fromLan.headers['access-control-allow-origin']).toBe('http://192.168.1.10:4848');
  expect(fromLan.headers.vary).toBe('Origin');
  expect((await ask('https://media.example.ts.net')).headers['access-control-allow-origin']).toBe(
    'https://media.example.ts.net',
  );
  const stranger = await ask('https://evil.example');
  expect(stranger.statusCode).toBe(200);
  expect(stranger.headers).not.toHaveProperty('access-control-allow-origin');
});

describe('indexer health', () => {
  /** Stands in for the indexers feature: one stored indexer, and a fake provider for it. */
  const fakeIndexers = (provider: { current?: FakeIndexerProvider }) =>
    defineFeature(({ app, database, registry }) => {
      const indexer = database.indexers.create({
        name: 'RuTor',
        kind: 'torznab',
        baseUrl: 'http://127.0.0.1:4490/torznab',
        enabled: true,
        priority: 1,
        minSeeders: 0,
        useFlareSolverr: false,
      });
      const tracker = new HealthTracker({
        getHealth: (id) => database.indexers.getHealth(id),
        saveHealth: (health) => {
          database.indexers.saveHealth(health);
        },
      });
      app.decorate('indexerHealth', tracker);
      const fake = new FakeIndexerProvider({ indexerId: indexer.id });
      provider.current = fake;
      registry.indexers.register(new HealthRecordingProvider(fake, tracker));
    });

  const failure = (health: IndexerHealth, at: Date): IndexerHealth => ({
    indexerId: health.indexerId,
    status: 'failing',
    consecutiveFailures: health.consecutiveFailures + 1,
    lastFailureAt: at.toISOString(),
    lastError: 'no answer within 60s',
  });

  it('raises Needs attention once an indexer is backed off, and resolves it when it answers', async () => {
    const provider: { current?: FakeIndexerProvider } = {};
    const published: ServerEvent[] = [];
    const { app, database, get, send, open } = await start({
      indexers: fakeIndexers(provider),
      listen: ({ events }) => {
        events.subscribe(({ event }) => published.push(event));
      },
    });
    const [indexer] = database.indexers.list();
    if (!indexer) throw new Error('no indexer');
    const fail = () => {
      app.indexerHealth.saveHealth(failure(database.indexers.getHealth(indexer.id), new Date()));
    };

    fail();
    fail();
    expect(await open('indexer_failing')).toEqual([]);
    fail();
    const [item] = await open('indexer_failing');
    expect(item).toMatchObject({ indexerId: indexer.id, kind: 'indexer_failing' });
    expect(item?.message).toMatch(
      /^RuTor has failed 3 times in a row: no answer within 60s\. Searches skip it until /,
    );
    expect(published.filter(({ type }) => type === 'indexer_health')).toHaveLength(3);

    const { body: list } = (await get('/api/health/indexers')) as Answer<{
      items: IndexerHealthEntry[];
    }>;
    expect(list.items).toEqual([
      expect.objectContaining({
        indexerId: indexer.id,
        name: 'RuTor',
        enabled: true,
        status: 'failing',
        consecutiveFailures: 3,
        attempts: 3,
        successRate: 0,
        lastError: 'no answer within 60s',
        backedOffUntil: expect.any(String) as string,
      }),
    ]);
    const { body: summary } = (await get('/api/health/summary')) as Answer<HealthSummary>;
    expect(summary.indexers).toEqual({ total: 1, healthy: 0, failing: 1, backedOff: 1 });

    // "Search again" tests it now. Still failing, the item stays.
    provider.current?.fail('test', new PluginError('unreachable', 'connection refused'));
    const url = `/api/attention/${item?.id ?? ''}/actions`;
    const refused = (await send('POST', url, { action: 'search_again' })) as Answer<{
      detail: string;
    }>;
    expect(refused.status).toBe(409);
    expect(await open('indexer_failing')).toHaveLength(1);

    provider.current?.recover('test');
    const answered = (await send('POST', url, {
      action: 'search_again',
    })) as Answer<AttentionEntry>;
    expect(answered.status).toBe(200);
    expect(answered.body.resolved).toBe(true);
    expect(await open('indexer_failing')).toEqual([]);
    const { body: after } = (await get('/api/health/indexers')) as Answer<{
      items: IndexerHealthEntry[];
    }>;
    expect(after.items[0]).toMatchObject({ status: 'healthy', attempts: 5, successRate: 0.2 });
    expect(after.items[0]).not.toHaveProperty('backedOffUntil');
  });

  it('resolves the item when a search answers again', async () => {
    const { app, database, open } = await start({ indexers: fakeIndexers({}) });
    const [indexer] = database.indexers.list();
    if (!indexer) throw new Error('no indexer');
    for (let count = 0; count < 3; count += 1) {
      app.indexerHealth.saveHealth(failure(database.indexers.getHealth(indexer.id), new Date()));
    }
    expect(await open('indexer_failing')).toHaveLength(1);
    app.indexerHealth.saveHealth({
      indexerId: indexer.id,
      status: 'healthy',
      consecutiveFailures: 0,
      responseMs: 300,
    });
    expect(await open('indexer_failing')).toEqual([]);
  });
});

describe('disk space', () => {
  const diskFeatures = (captured: { context?: FeatureContext }) => ({
    settings: settingsFeature,
    system: async (context: FeatureContext) => {
      captured.context = context;
      await systemFeature(context);
    },
  });

  it('warns below the threshold in the settings, in Needs attention and the system status', async () => {
    const media = join(temp, 'media');
    await mkdir(media);
    const captured: { context?: FeatureContext } = {};
    const { get, send, open } = await start(diskFeatures(captured), {
      dataDir: temp,
      mediaRoots: [media],
    });
    const published: ServerEvent[] = [];
    captured.context?.events.subscribe(({ event }) => published.push(event));

    // No disk is this full.
    let summary = ((await get('/api/health/summary')) as Answer<HealthSummary>).body;
    expect(summary.diskWarningBytes).toBe(20 * 1024 ** 3);
    expect(summary.disks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: media, role: 'media' }),
        expect.objectContaining({ path: temp, role: 'data' }),
      ]),
    );

    // Every disk has less than a petabyte free.
    const patched = await send('PATCH', '/api/settings', { diskSpaceWarningGb: 1024 ** 2 });
    expect(patched.status).toBe(200);
    // The system's own measurement every 10 minutes raises the warning.
    captured.context?.jobs.runNow('system.disk-space');
    await expect.poll(async () => (await open('disk_space_low')).length).toBe(1);
    const [item] = await open('disk_space_low');
    expect(item?.message).toMatch(/^Disk space is below 1 PB: /);
    expect(item?.message).toContain(`${media} (media) has`);
    const event = published.find(({ type }) => type === 'disk_space');
    expect(event).toMatchObject({
      disks: expect.arrayContaining([expect.objectContaining({ low: true })]) as unknown,
    });

    const { body: status } = (await get('/api/system/status')) as Answer<{
      disks: { path: string; low?: boolean }[];
    }>;
    expect(status.disks.find(({ path }) => path === media)).toMatchObject({ low: true });
    summary = ((await get('/api/health/summary')) as Answer<HealthSummary>).body;
    expect(summary.disks.every(({ low }) => low)).toBe(true);
    // The same warning again isn't a new item.
    expect(await open('disk_space_low')).toHaveLength(1);

    // 0 turns the warning off, and the item resolves.
    await send('PATCH', '/api/settings', { diskSpaceWarningGb: 0 });
    summary = ((await get('/api/health/summary')) as Answer<HealthSummary>).body;
    expect(summary.diskWarningBytes).toBe(0);
    expect(summary.disks.some(({ low }) => low)).toBe(false);
    expect(await open('disk_space_low')).toEqual([]);
  });
});

describe('cleanup', () => {
  /** Two imports of a film: the first file is replaced by the second, but is still on disk. */
  const supersede = async (database: Database, media: string) => {
    const folder = join(media, 'Heat (1995)');
    await mkdir(folder, { recursive: true });
    const oldPath = join(folder, 'Heat (1995) 720p.mkv');
    const newPath = join(folder, 'Heat (1995) 2160p.mkv');
    const items: DownloadItem[] = [];
    await writeFile(oldPath, 'old copy');
    await writeFile(newPath, 'new copy');
    const titleId: TitleId = database.titles.create({
      mediaType: 'film',
      title: 'Heat',
      year: 1995,
      externalIds: { tmdb: '949' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    }).id;
    for (const [number, path, at] of [
      [1, oldPath, '2026-12-01T12:00:00.000Z'],
      [2, newPath, '2026-12-10T12:00:00.000Z'],
    ] as const) {
      const infoHash = InfoHashSchema.parse(String(number).padStart(40, '0'));
      const releaseName = `Heat.1995.${String(number)}-GRP`;
      const release = database.releases.record({
        parsed: {
          rawTitle: releaseName,
          alternativeTitles: [],
          seasons: [],
          episodes: [],
          absoluteEpisodes: [],
          complete: false,
          audioLanguages: [],
          subtitleLanguages: [],
          languageTokens: [],
          proper: false,
          repack: false,
        },
        titleId,
        releaseName,
        indexerId: database.indexers.create({
          name: `Indexer ${String(number)}`,
          kind: 'torznab',
          baseUrl: 'http://127.0.0.1:4490/torznab',
          enabled: false,
          priority: number,
          minSeeders: 0,
          useFlareSolverr: false,
        }).id,
        downloadUrl: `magnet:?xt=urn:btih:${infoHash}`,
        infoHash,
        sizeBytes: 8,
        categories: [2000],
        attributes: {},
      });
      const grab = database.grabs.create({
        titleId,
        releaseId: release.id,
        magnetUri: `magnet:?xt=urn:btih:${infoHash}`,
        infoHash,
        status: 'grabbed',
      });
      const item = database.downloads.create({
        grabId: grab.id,
        titleId,
        releaseId: release.id,
        infoHash,
        torrentName: releaseName,
        sizeBytes: 8,
        downloadedBytes: 8,
        progress: 1,
        status: 'imported',
        downloadPath: join(temp, 'downloads', releaseName),
      });
      items.push(item);
      database.imports.finish({
        id: ImportResultIdSchema.parse(randomUUID()),
        downloadItemId: item.id,
        grabId: grab.id,
        titleId,
        status: 'imported',
        files: [{ sourcePath: join(temp, 'x.mkv'), destinationPath: path, sizeBytes: 8 }],
        createdAt: at,
      });
    }
    database.files.create({ titleId, episodeIds: [], path: newPath, sizeBytes: 8 });
    return { oldPath, newPath, titleId, items };
  };

  const exists = (path: string) =>
    stat(path).then(
      () => true,
      () => false,
    );

  it('suggests an old file a later import replaced, and removes it only when confirmed', async () => {
    const media = join(temp, 'media');
    const { database, get, send } = await start({}, { mediaRoots: [media] });
    const { oldPath, newPath, titleId } = await supersede(database, media);

    const { body: cleanup } = (await get('/api/health/cleanup')) as Answer<CleanupList>;
    expect(cleanup.items).toEqual([
      expect.objectContaining({ kind: 'superseded_file', path: oldPath, titleName: 'Heat' }),
    ]);
    expect(cleanup.warnings).toEqual([
      'No download client is set up, so finished torrents were not checked',
    ]);
    // A suggestion deletes nothing.
    expect(await exists(oldPath)).toBe(true);

    // No recycle folder, so it must be confirmed.
    const url = '/api/health/cleanup/remove-file';
    const unconfirmed = (await send('POST', url, { path: oldPath })) as Answer<{ detail: string }>;
    expect(unconfirmed.status).toBe(400);
    expect(await exists(oldPath)).toBe(true);

    // Only a file the database knows as superseded.
    const current = await send('POST', url, { path: newPath, deletePermanently: true });
    expect(current.status).toBe(404);
    expect(await exists(newPath)).toBe(true);
    const outside = join(temp, 'elsewhere.mkv');
    await writeFile(outside, 'x');
    expect((await send('POST', url, { path: outside, deletePermanently: true })).status).toBe(404);
    expect(await exists(outside)).toBe(true);

    const removed = await send('POST', url, { path: oldPath, deletePermanently: true });
    expect(removed).toEqual({
      status: 200,
      body: { path: oldPath, outcome: 'deleted', freedBytes: 8 },
    });
    expect(await exists(oldPath)).toBe(false);
    expect(await exists(newPath)).toBe(true);
    expect(database.history.list({ limit: 10, titleId }).map(({ type }) => type)).toContain(
      'file_deleted',
    );
    expect(((await get('/api/health/cleanup')) as Answer<CleanupList>).body.items).toEqual([]);
  });

  it('suggests a finished torrent past the seed target from the settings', async () => {
    const media = join(temp, 'media');
    const captured: { context?: FeatureContext } = {};
    const { database, get, send } = await start(
      {
        settings: settingsFeature,
        capture: (context) => {
          captured.context = context;
        },
      },
      { mediaRoots: [media] },
    );
    const { items } = await supersede(database, media);
    const [first] = items;
    if (!first || !captured.context) throw new Error('no download');
    const client = new FakeDownloadClient();
    captured.context.registry.downloadClient = client;
    await client.add({
      source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${first.infoHash}` },
      mode: 'start',
      category: 'arrhub-films',
      tags: [grabTag(first.grabId)],
    });
    client.update(first.infoHash, {
      status: 'seeding',
      sizeBytes: 8,
      ratio: 3,
      savePath: join(temp, 'downloads'),
      contentPath: first.downloadPath ?? '',
    });

    // No target, and still seeding: it stays.
    let cleanup = ((await get('/api/health/cleanup')) as Answer<CleanupList>).body;
    expect(cleanup.items.map(({ kind }) => kind)).toEqual(['superseded_file']);

    await send('PATCH', '/api/settings', { seedRatio: 2 });
    cleanup = ((await get('/api/health/cleanup')) as Answer<CleanupList>).body;
    expect(cleanup.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'seeded_torrent',
          downloadItemId: first.id,
          reclaimableBytes: 8,
          ratio: 3,
        }),
      ]),
    );
    expect(cleanup.warnings).toEqual([]);
    // Suggested only: accepting it is the queue's remove route.
    expect(client.calls.map(({ method }) => method)).not.toContain('remove');
  });
});
