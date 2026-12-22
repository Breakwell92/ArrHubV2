import type { NetworkInterfaceInfo } from 'node:os';
import { PluginError } from '@arrhub/contracts';
import type { AddTorrentRequest, Problem, ServerEvent } from '@arrhub/contracts';
import { FakeDownloadClient } from '@arrhub/contracts/fakes';
import { judgeBinding } from '@arrhub/download-qbittorrent';
import type { LocalInterfaces, QbittorrentBinding } from '@arrhub/download-qbittorrent';
import { afterEach, describe, expect, it } from 'vitest';
import type { Registry } from '../../registry/registry.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import type { Connect } from './checks.js';
import { VpnRefusedError } from './guarded-client.js';
import { createDownloadClientFeature } from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const info = (address: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${address}/24`,
});

const secret = 'hunter2-very-secret';
const grab: AddTorrentRequest = {
  source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${'a'.repeat(40)}` },
  mode: 'start',
  category: 'arrhub-films',
  tags: ['grab-1'],
};

const start = async () => {
  const client = new FakeDownloadClient();
  // What qBittorrent and this machine say. Tests change them.
  const world: { binding: QbittorrentBinding; here: LocalInterfaces } = {
    binding: { interfaceId: 'wg0', address: '', up: [{ id: 'wg0', name: 'wg0' }] },
    here: { wg0: [info('10.2.0.2')] },
  };
  const connected: Parameters<Connect>[0][] = [];
  const connect: Connect = (settings) => {
    connected.push(settings);
    return {
      client,
      // Like QbittorrentVpnCheck: in a container, this machine's interfaces aren't looked at.
      vpn: {
        check: (required) =>
          Promise.resolve(
            settings.inContainer
              ? judgeBinding(required, world.binding, undefined, 'container')
              : judgeBinding(required, world.binding, world.here),
          ),
      },
    };
  };
  const feature = createDownloadClientFeature(connect);
  let registry: Registry | undefined;
  const events: ServerEvent[] = [];
  const server = await createTestApp({
    features: {
      'download-client': (context) => {
        registry = context.registry;
        context.events.subscribe(({ event }) => events.push(event));
        return feature(context);
      },
    },
  });
  cleanups.push(() => server.app.close());
  if (!registry) throw new Error('the feature did not load');
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>(), text: response.body };
  };
  return { ...server, registry, client, world, connected, send, events };
};

const setUp = async () => {
  const server = await start();
  const saved = await server.send('PATCH', '/api/download-client', {
    baseUrl: 'http://127.0.0.1:8080',
    username: 'admin',
    password: secret,
    vpnInterface: 'wg0',
  });
  expect(saved.status).toBe(200);
  return server;
};

describe('download client settings', () => {
  it('starts with no address and the default categories', async () => {
    const { send } = await start();
    expect(await send('GET', '/api/download-client')).toMatchObject({
      status: 200,
      body: {
        hasPassword: false,
        categories: { film: 'arrhub-films', series: 'arrhub-series', anime: 'arrhub-anime' },
      },
    });
  });

  it('keeps the password on the server', async () => {
    const { send, database, lines, connected } = await setUp();
    const got = await send('GET', '/api/download-client');
    expect(got.body).toEqual({
      baseUrl: 'http://127.0.0.1:8080',
      username: 'admin',
      hasPassword: true,
      vpnInterface: 'wg0',
      categories: { film: 'arrhub-films', series: 'arrhub-series', anime: 'arrhub-anime' },
    });
    expect(got.text).not.toContain(secret);
    expect(database.downloadClient.getPassword()).toBe(secret);
    expect(connected.at(-1)?.password).toBe(secret);

    // Left out, it stays. A new address drops it, so it can't be sent somewhere else.
    await send('PATCH', '/api/download-client', { vpnInterface: null });
    expect(database.downloadClient.getPassword()).toBe(secret);
    const moved = await send('PATCH', '/api/download-client', { baseUrl: 'http://10.0.0.9:8080' });
    expect(moved.body).toMatchObject({ hasPassword: false });
    expect(moved.body).not.toHaveProperty('vpnInterface');
    expect(lines.join('\n')).not.toContain(secret);
  });

  it('only takes categories that start with arrhub-', async () => {
    const { send } = await setUp();
    const refused = await send('PATCH', '/api/download-client', {
      categories: { film: 'radarr', series: 'arrhub-tv' },
    });
    expect(refused.status).toBe(400);
    expect((refused.body as Problem).errors?.map(({ path }) => path)).toEqual([
      'body.categories.film',
    ]);
    const reset = await send('PATCH', '/api/download-client', {
      categories: { series: 'arrhub-tv', anime: null },
    });
    expect(reset.body).toMatchObject({
      categories: { film: 'arrhub-films', series: 'arrhub-tv', anime: 'arrhub-anime' },
    });
  });

  it('refuses an address with a password in it, or none at all', async () => {
    const { send } = await start();
    const inUrl = await send('PATCH', '/api/download-client', { baseUrl: 'http://a:b@host:8080' });
    expect(inUrl.status).toBe(400);
    expect(inUrl.text).not.toContain('a:b');
    expect((await send('PATCH', '/api/download-client', { username: 'x' })).status).toBe(400);
  });
});

describe('the test button', () => {
  it('tests the connection and the VPN without saving', async () => {
    const { send, database, world } = await setUp();
    expect(await send('POST', '/api/download-client/test', {})).toEqual(
      expect.objectContaining({
        status: 200,
        body: {
          ok: true,
          message: 'Connected to qBittorrent. qBittorrent is bound to wg0, and it is up',
        },
      }),
    );
    world.binding = { ...world.binding, interfaceId: '' };
    const unbound = await send('POST', '/api/download-client/test', { vpnInterface: 'wg0' });
    expect(unbound.body).toMatchObject({ ok: false });
    expect((await send('POST', '/api/download-client/test', { vpnInterface: null })).body).toEqual({
      ok: true,
      message: 'Connected to qBittorrent',
    });
    expect(database.downloadClient.get()?.vpnInterface).toBe('wg0');
  });

  it('tests the container setting without saving it', async () => {
    const { send, database, world, connected } = await setUp();
    world.here = {};
    expect((await send('POST', '/api/download-client/test', {})).body).toMatchObject({
      ok: false,
    });
    const contained = await send('POST', '/api/download-client/test', { inContainer: true });
    expect(contained.body).toMatchObject({ ok: true });
    expect(connected.at(-1)?.inContainer).toBe(true);
    expect(database.downloadClient.get()).not.toHaveProperty('inContainer');
  });

  it('says why the connection failed', async () => {
    const { send, client } = await setUp();
    client.fail('test', new PluginError('auth', 'qBittorrent refused the username or password'));
    expect((await send('POST', '/api/download-client/test', {})).body).toEqual({
      ok: false,
      message: 'qBittorrent refused the username or password',
    });
  });
});

describe('the VPN check before grabbing', () => {
  it('sends the torrent when bound to the interface and it is up', async () => {
    const { app, registry, client } = await setUp();
    expect(await app.downloadClientChecks.beforeGrab()).toMatchObject({ ok: true });
    await registry.downloadClient?.add(grab);
    expect(client.calls.map(({ method }) => method)).toEqual(['add']);
    expect(app.downloadClientChecks.status()).toEqual({
      vpn: { ok: true, message: 'qBittorrent is bound to wg0, and it is up' },
    });
  });

  it('refuses when qBittorrent is not bound, and raises one attention item', async () => {
    const { app, registry, client, world, database, events } = await setUp();
    world.binding = { ...world.binding, interfaceId: '' };
    await expect(registry.downloadClient?.add(grab)).rejects.toBeInstanceOf(VpnRefusedError);
    await expect(registry.downloadClient?.add(grab)).rejects.toThrow('nothing was sent');
    expect(client.calls).toEqual([]);
    expect(app.downloadClientChecks.status().vpn).toMatchObject({ ok: false });
    const open = database.attention.listOpen();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ kind: 'vpn_check_failed' });
    expect(open[0]).not.toHaveProperty('titleId');
    // Raised through the attention list, and announced once: the second failure is the same.
    expect(events.filter(({ type }) => type === 'attention_added')).toEqual([
      expect.objectContaining({
        item: expect.objectContaining({ id: open[0]?.id }) as unknown,
        openCount: 1,
      }),
    ]);
  });

  it('refuses when the interface is down, and resolves the item once it is back', async () => {
    const { app, registry, client, world, database, events } = await setUp();
    world.here = {};
    await expect(registry.downloadClient?.add(grab)).rejects.toThrow(
      'wg0 is down on this machine, so nothing was sent to qBittorrent',
    );
    expect(client.calls).toEqual([]);
    expect(database.attention.countOpen()).toBe(1);

    world.here = { wg0: [info('10.2.0.2')] };
    await app.downloadClientChecks.refresh();
    expect(database.attention.countOpen()).toBe(0);
    expect(events.map(({ type }) => type)).toEqual(['attention_added', 'attention_resolved']);
    expect(app.downloadClientChecks.status()).toEqual({
      downloadClient: { ok: true },
      vpn: { ok: true, message: 'qBittorrent is bound to wg0, and it is up' },
    });
  });

  it('looks for the interface on this machine unless qBittorrent runs in a container', async () => {
    const { app, registry, client, world, send, connected } = await setUp();
    expect(connected.at(-1)?.inContainer).toBe(false);
    // Behind a VPN container, wg0 is in the container, not on this machine.
    world.here = {};
    await expect(registry.downloadClient?.add(grab)).rejects.toThrow('wg0 is down on this machine');

    const saved = await send('PATCH', '/api/download-client', { inContainer: true });
    expect(saved.body).toMatchObject({ inContainer: true });
    expect(connected.at(-1)?.inContainer).toBe(true);
    await app.downloadClientChecks.refresh();
    expect(app.downloadClientChecks.status().vpn).toEqual({
      ok: true,
      message:
        "qBittorrent is bound to wg0, and says it is up. ArrHub can't see the container's interfaces itself",
    });
    await registry.downloadClient?.add(grab);
    expect(client.calls.map(({ method }) => method)).toEqual(['test', 'add']);

    // It still trusts qBittorrent's own list, which says when the interface is down.
    world.binding = { ...world.binding, up: [] };
    expect(await app.downloadClientChecks.beforeGrab()).toEqual({
      ok: false,
      message: 'wg0 is down where qBittorrent runs',
    });

    await send('PATCH', '/api/download-client', { inContainer: false });
    expect(connected.at(-1)?.inContainer).toBe(false);
  });

  it('refuses when bound to another interface', async () => {
    const { app, world } = await setUp();
    world.binding = { interfaceId: 'eth0', address: '', up: [{ id: 'eth0', name: 'eth0' }] };
    expect(await app.downloadClientChecks.beforeGrab()).toEqual({
      ok: false,
      message: 'qBittorrent is bound to eth0, not wg0',
    });
  });

  it('keeps to its own categories', async () => {
    const { registry, client } = await setUp();
    await expect(registry.downloadClient?.add({ ...grab, category: 'radarr' })).rejects.toThrow(
      'arrhub-',
    );
    expect(client.calls).toEqual([]);
  });

  it('grabs without a check when no VPN is required, but not without a client', async () => {
    const empty = await start();
    expect(await empty.app.downloadClientChecks.beforeGrab()).toMatchObject({ ok: false });
    expect(empty.registry.downloadClient).toBeUndefined();

    const { app, send } = await setUp();
    await send('PATCH', '/api/download-client', { vpnInterface: null });
    expect(await app.downloadClientChecks.beforeGrab()).toEqual({ ok: true });
    expect(app.downloadClientChecks.status()).toEqual({});
  });
});
