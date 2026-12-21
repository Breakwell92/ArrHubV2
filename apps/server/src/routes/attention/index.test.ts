// Needs attention over HTTP. The indexer and qBittorrent are fakes, and the pick step is the rule
// pick with auto-pick off, so every automatic search asks. Nothing here reaches the network.
import type { NetworkInterfaceInfo } from 'node:os';
import { IndexerIdSchema, problemTypes } from '@arrhub/contracts';
import type {
  AttentionEntry,
  IndexerResult,
  ReleaseId,
  ImportResult,
  ServerEvent,
  Title,
} from '@arrhub/contracts';
import { FakeDownloadClient, FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { judgeBinding } from '@arrhub/download-qbittorrent';
import type { LocalInterfaces, QbittorrentBinding } from '@arrhub/download-qbittorrent';
import { rulePick } from '@arrhub/search';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createBlocklistFeature } from '../blocklist/index.js';
import { createDownloadClientFeature } from '../download-client/index.js';
import { createGrabFeature } from '../grab/index.js';
import { FailedCheckError } from '../queue/failed-check.js';
import type { FailedCheckActions } from '../queue/failed-check.js';
import library from '../library/index.js';
import { createSearchFeature } from '../search/index.js';
import { orchestratorOf } from '../search/orchestrator.js';
import { createAttentionFeature } from './index.js';

const gb = 1024 ** 3;
const indexerId = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000a');

const result = (releaseName: string, sizeGb: number, seeders = 40): IndexerResult => ({
  releaseName,
  indexerId,
  downloadUrl: `magnet:?xt=urn:btih:${Buffer.from(releaseName).toString('hex').slice(0, 40)}`,
  sizeBytes: Math.round(sizeGb * gb),
  seeders,
  categories: [2000],
  attributes: {},
});

const capabilities = {
  categories: [{ id: 2000, name: 'Movies', mediaTypes: ['film' as const], platforms: [] }],
  filmIds: [],
  episodeIds: [],
};

const info = (address: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${address}/24`,
});

const apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

const start = async (extra: Record<string, Feature> = {}) => {
  const pick = rulePick({ autoPickClosest: () => false });
  const client = new FakeDownloadClient();
  const world: { binding: QbittorrentBinding; here: LocalInterfaces } = {
    binding: { interfaceId: 'wg0', address: '', up: [{ id: 'wg0', name: 'wg0' }] },
    here: { wg0: [info('10.2.0.2')] },
  };
  const events: ServerEvent[] = [];
  let context: FeatureContext | undefined;
  const server = await createTestApp({
    features: {
      attention: (feature) => {
        context = feature;
        feature.events.subscribe(({ event }) => events.push(event));
        return createAttentionFeature(pick)(feature);
      },
      blocklist: createBlocklistFeature(),
      'download-client': createDownloadClientFeature(() => ({
        client,
        vpn: {
          check: (required) => Promise.resolve(judgeBinding(required, world.binding, world.here)),
        },
      })),
      grab: createGrabFeature(pick),
      library,
      search: createSearchFeature(pick),
      ...extra,
    },
  });
  apps.push(server.app);
  if (!context) throw new Error('the attention feature did not load');
  const feature = context;
  feature.registry.indexers.register(
    new FakeIndexerProvider({
      indexerId,
      capabilities,
      results: [
        result('Heat.1995.1080p.BluRay.x264-GRP', 12),
        result('Heat.1995.1080p.WEB-DL.DDP5.1.H.264-GRP', 7, 300),
      ],
    }),
  );

  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    const body: unknown = response.body === '' ? undefined : response.json();
    return { status: response.statusCode, body };
  };
  const saved = await send('PATCH', '/api/download-client', {
    baseUrl: 'http://127.0.0.1:8080',
    vpnInterface: 'wg0',
  });
  if (saved.status !== 200) throw new Error('the download client was not saved');

  const film: Title = server.database.titles.create({
    mediaType: 'film',
    title: 'Heat',
    year: 1995,
    runtimeMinutes: 170,
    alternativeTitles: [],
    externalIds: { tmdb: '949' },
    monitored: true,
    waitForMatch: false,
  });

  /** Runs an automatic search, which asks, and answers the item it adds. */
  const ask = async (): Promise<AttentionEntry> => {
    expect(await orchestratorOf(feature).automatic({ titleId: film.id })).toEqual({
      outcome: 'needs_attention',
    });
    const page = (await send('GET', '/api/attention?resolved=false')).body as {
      items: AttentionEntry[];
    };
    const [item] = page.items;
    if (!item) throw new Error('nothing was added');
    return item;
  };
  const act = (id: string, body: object) => send('POST', `/api/attention/${id}/actions`, body);
  const adds = () => client.calls.filter(({ method }) => method === 'add');

  return { ...server, client, world, events, film, send, ask, act, adds };
};

describe('Needs attention routes', () => {
  it('lists open items with the title and the releases, without their links', async () => {
    const { send, ask, film } = await start();
    expect((await send('GET', '/api/attention')).body).toEqual({ items: [], total: 0 });
    const item = await ask();
    expect(item).toMatchObject({ kind: 'approval_required', titleId: film.id, titleName: 'Heat' });
    expect(item.offers).toHaveLength(2);
    expect(item.releases.map(({ id }) => id).sort()).toEqual(
      item.offers.map(({ releaseId }) => releaseId).sort(),
    );
    expect(JSON.stringify(item)).not.toContain('magnet:');
    expect((await send('GET', '/api/attention?kind=failed_check')).body).toMatchObject({
      total: 0,
    });
  });

  it('grabs an offered release as the user and resolves the item', async () => {
    const { send, ask, act, adds, events, database } = await start();
    const item = await ask();
    const releaseId = item.offers[1]?.releaseId as ReleaseId;
    const answered = await act(item.id, { action: 'grab', releaseId });
    expect(answered).toMatchObject({ status: 200, body: { id: item.id, resolved: true } });
    expect(adds()).toHaveLength(1);
    expect(database.picks.listRecent('user', 1)[0]).toMatchObject({
      releaseId,
      shortlistId: item.shortlistId,
    });
    expect(events).toContainEqual({
      type: 'attention_resolved',
      attentionItemId: item.id,
      openCount: 0,
    });
    // Kept as history.
    expect((await send('GET', '/api/attention?resolved=true')).body).toMatchObject({
      total: 1,
      items: [{ id: item.id, resolved: true }],
    });
    const again = await act(item.id, { action: 'dismiss' });
    expect(again).toMatchObject({ status: 409, body: { type: problemTypes.alreadyResolved } });
  });

  it('sends nothing and keeps the item when the VPN check fails', async () => {
    const { ask, act, adds, world, database } = await start();
    const item = await ask();
    world.binding = { ...world.binding, interfaceId: '' };
    const releaseId = item.offers[0]?.releaseId as ReleaseId;
    const refused = await act(item.id, { action: 'grab', releaseId });
    expect(refused).toMatchObject({ status: 409, body: { type: problemTypes.vpnCheckFailed } });
    expect(adds()).toEqual([]);
    expect(database.attention.get(item.id)?.resolved).toBe(false);
  });

  it('refuses unknown items, releases it does not offer and actions its kind does not allow', async () => {
    const { ask, act, database, film } = await start();
    const missing = await act('00000000-0000-4000-8000-0000000000ff', { action: 'dismiss' });
    expect(missing.status).toBe(404);
    const item = await ask();
    const stranger = await act(item.id, {
      action: 'grab',
      releaseId: '00000000-0000-4000-8000-0000000000ee',
    });
    expect(stranger.status).toBe(404);
    const failed = database.attention.create({
      titleId: film.id,
      kind: 'failed_check',
      message: 'Japanese audio',
      offers: [],
    });
    const refused = await act(failed.id, { action: 'wait_for_match' });
    expect(refused).toMatchObject({ status: 400, body: { type: problemTypes.validationFailed } });
  });

  it('waits for a match', async () => {
    const { ask, act, database, film } = await start();
    const item = await ask();
    expect((await act(item.id, { action: 'wait_for_match' })).status).toBe(200);
    expect(database.titles.get(film.id)?.waitForMatch).toBe(true);
  });

  it('blocklists the release a user turned down and searches again', async () => {
    const { ask, act, database, film } = await start();
    const item = await ask();
    const offered = database.releases.get(item.offers[0]?.releaseId as ReleaseId);
    // An "always ask" item names the release it would grab.
    database.attention.update(item.id, { releaseId: offered?.id ?? null });
    expect((await act(item.id, { action: 'search_again' })).status).toBe(200);
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({ releaseName: offered?.releaseName, reason: 'manual' }),
    ]);
    // The search again asks about what is left.
    await vi.waitFor(() => {
      expect(database.attention.listOpen(film.id)).toHaveLength(1);
    });
    expect(database.attention.listOpen(film.id)[0]?.offers).toHaveLength(1);
  });

  it("fails a failed check's grab, or keeps it anyway", async () => {
    const { ask, act, client, database, film } = await start();
    const item = await ask();
    const releaseId = item.offers[0]?.releaseId as ReleaseId;
    await act(item.id, { action: 'grab', releaseId });
    const raise = () =>
      database.attention.create({
        titleId: film.id,
        kind: 'failed_check',
        releaseId,
        message: 'The file has Japanese audio',
        offers: [],
      });

    const kept = raise();
    expect((await act(kept.id, { action: 'keep_anyway' })).status).toBe(200);
    expect(client.calls.filter(({ method }) => method === 'remove')).toEqual([]);

    const failed = raise();
    expect((await act(failed.id, { action: 'search_again' })).status).toBe(200);
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({ releaseId, reason: 'bad_language' }),
    ]);
    expect(database.grabs.list({ titleId: film.id })[0]?.status).toBe('failed');
  });

  it('checks the VPN again for the server VPN item', async () => {
    const { act, database, world } = await start();
    const item = database.attention.create({
      kind: 'vpn_check_failed',
      message: 'wg0 is down',
      offers: [],
    });
    world.binding = { ...world.binding, interfaceId: '' };
    const refused = await act(item.id, { action: 'search_again' });
    expect(refused).toMatchObject({ status: 409, body: { type: problemTypes.vpnCheckFailed } });
    world.binding = { ...world.binding, interfaceId: 'wg0' };
    expect(await act(item.id, { action: 'search_again' })).toMatchObject({
      status: 200,
      body: { resolved: true },
    });
  });
});

describe('a failed check with the post-download check on the server', () => {
  /** The queue feature's choices, faked: `status` is how the resumed import ends. */
  const fakeFailedCheck = () => {
    const calls: [string, string][] = [];
    const state = { status: 'failed' as ImportResult['status'], searchFails: true };
    const failedCheck: FailedCheckActions = {
      keepAnyway: (id) => {
        calls.push(['keepAnyway', id]);
        return Promise.resolve({
          status: state.status,
          ...(state.status !== 'imported' && { error: 'The file is gone' }),
        } as ImportResult);
      },
      searchAgain: (id) => {
        calls.push(['searchAgain', id]);
        if (state.searchFails) {
          return Promise.reject(new FailedCheckError('unreachable', 'qBittorrent did not answer'));
        }
        return Promise.resolve();
      },
    };
    const feature: Feature = ({ app }) => {
      app.decorate('failedCheck', failedCheck);
    };
    return { calls, state, feature };
  };

  it('resumes the import to keep it anyway, and resolves only once it is imported', async () => {
    const fake = fakeFailedCheck();
    const { act, ask, database, film } = await start({ queue: fake.feature });
    const releaseId = (await ask()).offers[0]?.releaseId as ReleaseId;
    const item = database.attention.create({
      titleId: film.id,
      kind: 'failed_check',
      releaseId,
      message: 'The file has Japanese audio',
      offers: [],
    });
    expect(await act(item.id, { action: 'keep_anyway' })).toMatchObject({
      status: 409,
      body: { title: 'The file is gone' },
    });
    expect(database.attention.get(item.id)?.resolved).toBe(false);
    fake.state.status = 'imported';
    expect(await act(item.id, { action: 'keep_anyway' })).toMatchObject({
      status: 200,
      body: { resolved: true },
    });
    expect(fake.calls).toEqual([
      ['keepAnyway', item.id],
      ['keepAnyway', item.id],
    ]);
  });

  it('removes the download to search again, and answers its refusals', async () => {
    const fake = fakeFailedCheck();
    const { act, ask, database, film, client } = await start({ queue: fake.feature });
    const releaseId = (await ask()).offers[0]?.releaseId as ReleaseId;
    const item = database.attention.create({
      titleId: film.id,
      kind: 'failed_check',
      releaseId,
      message: 'The file has Japanese audio',
      offers: [],
    });
    expect((await act(item.id, { action: 'search_again' })).status).toBe(502);
    expect(database.attention.get(item.id)?.resolved).toBe(false);
    fake.state.searchFails = false;
    expect(await act(item.id, { action: 'search_again' })).toMatchObject({
      status: 200,
      body: { resolved: true },
    });
    // The post-download check did the work, not the generic path.
    expect(database.blocklist.list()).toEqual([]);
    expect(client.calls.filter(({ method }) => method === 'remove')).toEqual([]);
  });
});
