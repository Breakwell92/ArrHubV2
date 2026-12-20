import { inspect } from 'node:util';
import type { AddTorrentRequest, DownloadClient, PluginErrorKind } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { QbittorrentClient, type QbittorrentOptions } from './client.js';
import { FakeQbittorrent, type FakeVersion } from './testing/fake-server.js';
import { makeHybridTorrent, makeTorrent } from './testing/torrents.js';

const plain = makeTorrent('plain');
const hybrid = makeHybridTorrent('hybrid');
const unknown = 'f'.repeat(40);

const servers: FakeQbittorrent[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop()));
});

async function setUp(version: FakeVersion = '5.3.1', options: Partial<QbittorrentOptions> = {}) {
  const server = new FakeQbittorrent(version);
  server.known.push(plain, hybrid);
  servers.push(server);
  const baseUrl = await server.start();
  const { username, password } = server;
  const client: DownloadClient = new QbittorrentClient({
    baseUrl,
    username,
    password,
    pollMs: 5,
    ...options,
  });
  return { server, client, baseUrl };
}

const magnet = (magnetUri: string, change: Partial<AddTorrentRequest> = {}): AddTorrentRequest => ({
  source: { kind: 'magnet', magnetUri },
  mode: 'start',
  tags: ['grab-1'],
  ...change,
});

const file = (content: Uint8Array, change: Partial<AddTorrentRequest> = {}): AddTorrentRequest => ({
  source: { kind: 'file', content },
  mode: 'start',
  tags: ['grab-1'],
  ...change,
});

const failure = (kind: PluginErrorKind): unknown =>
  expect.objectContaining({ name: 'PluginError', kind });

describe.each(['4.6.7', '5.0.5', '5.3.1'] as const)('with qBittorrent %s', (version) => {
  it('signs in once, and again when the session expires', async () => {
    const { server, client } = await setUp(version);
    await Promise.all([client.test(), client.listByTag('a'), client.listByTag('b')]);
    const before = server.count('auth/login');
    await client.listByTag('a');
    expect(server.count('auth/login')).toBe(before);

    server.expireSessions();
    await Promise.all([client.listByTag('a'), client.listByTag('b')]);
    expect(server.count('auth/login')).toBe(before + 1);
  });

  it('tries a refused password only once, until it is tested again', async () => {
    const { server, client } = await setUp(version, { password: 'wrong' });
    await expect(client.test()).rejects.toEqual(failure('auth'));
    await expect(client.listByTag('a')).rejects.toEqual(failure('auth'));
    expect(server.count('auth/login')).toBe(1);
    await expect(client.test()).rejects.toEqual(failure('auth'));
    expect(server.count('auth/login')).toBe(2);
  });

  it('gets the file list of a magnet link, then downloads the files it wants', async () => {
    const { server, client } = await setUp(version);
    server.addDelay = 3;
    const added = await client.add(
      magnet(plain.magnetUri, { mode: 'metadata_only', category: 'arrhub-film' }),
    );
    expect(added).toEqual({ infoHash: plain.v1, alreadyPresent: false });
    expect(await client.getFiles(plain.v1)).toBeUndefined();
    await expect(client.setWantedFiles(plain.v1, [0])).rejects.toEqual(failure('bad_response'));

    const waiting = client.getFiles(plain.v1, { waitMs: 5000 });
    server.deliverMetadata(plain.v1);
    expect(await waiting).toEqual([
      { index: 0, path: 'plain/video.mkv', sizeBytes: 11, wanted: true },
      { index: 1, path: 'plain/notes.txt', sizeBytes: 11, wanted: true },
    ]);
    expect(await client.listByTag('grab-1')).toMatchObject([
      { infoHash: plain.v1, status: 'checking', category: 'arrhub-film', tags: ['grab-1'] },
    ]);
    server.settle();
    expect((await client.listByTag('grab-1'))[0]?.status).toBe('paused');

    await client.setWantedFiles(plain.v1, [1]);
    expect((await client.getFiles(plain.v1))?.map(({ wanted }) => wanted)).toEqual([false, true]);
    await client.setWantedFiles(plain.v1, [0]);
    expect((await client.getFiles(plain.v1))?.map(({ wanted }) => wanted)).toEqual([true, false]);
    await expect(client.setWantedFiles(plain.v1, [2])).rejects.toEqual(failure('bad_response'));

    await client.start(plain.v1);
    expect((await client.listByTag('grab-1'))[0]?.status).toBe('stalled');
  });

  it('adds a torrent file, and stops it at once for its file list', async () => {
    const { server, client } = await setUp(version);
    await client.add(file(plain.content, { mode: 'metadata_only' }));
    expect(await client.getFiles(plain.v1)).toHaveLength(2);
    expect((await client.listByTag('grab-1'))[0]?.status).toBe('paused');
    await client.remove(plain.v1, { deleteData: true });
    expect(server.torrents.size).toBe(0);
    await client.add(file(plain.content));
    expect((await client.listByTag('grab-1'))[0]?.status).toBe('stalled');
  });

  it('leaves a torrent that is already there as it is', async () => {
    const { server, client } = await setUp(version);
    await client.add(magnet(plain.magnetUri, { tags: ['theirs'] }));
    expect(await client.add(file(plain.content, { category: 'ours' }))).toEqual({
      infoHash: plain.v1,
      alreadyPresent: true,
    });
    expect(server.count('torrents/add')).toBe(1);
    expect(server.categories.size).toBe(0);
    expect(await client.listByTag('theirs')).toMatchObject([{ tags: ['theirs'] }]);
  });

  it('still finds a hybrid torrent after its metadata changes its id', async () => {
    const { server, client } = await setUp(version);
    const { infoHash } = await client.add(magnet(hybrid.magnetUri, { mode: 'metadata_only' }));
    expect(infoHash).toBe(hybrid.v1);
    server.deliverMetadata(hybrid.v1);

    const id = hybrid.v2.slice(0, 40);
    expect(await client.getFiles(infoHash)).toHaveLength(1);
    expect((await client.listByTag('grab-1'))[0]?.infoHash).toBe(id);
    for (const hash of [infoHash, id, hybrid.v2, hybrid.v2.toUpperCase()]) {
      await client.addTags(hash, [hash]);
      expect(await client.listByTag(hash)).toHaveLength(1);
    }
    expect(await client.add(magnet(hybrid.magnetUri))).toEqual({
      infoHash: id,
      alreadyPresent: true,
    });
    await client.remove(infoHash, { deleteData: false });
    expect(server.torrents.size).toBe(0);
  });

  it('sets seeding limits and keeps the ones it does not manage', async () => {
    const { server, client } = await setUp(version);
    await client.add(file(plain.content));
    server.update(plain.v1, { inactive_seeding_time_limit: 90 });
    if (version === '5.3.1') server.update(plain.v1, { share_limits_mode: 'MatchAll' });
    await client.setSeedingLimits(plain.v1, { ratio: 1.5, minutes: 0.5 });
    expect(server.limitsOf(plain.v1)).toMatchObject({
      ratioLimit: '1.5',
      seedingTimeLimit: '1',
      inactiveSeedingTimeLimit: '90',
      ...(version === '5.3.1' && { shareLimitsMode: 'MatchAll', shareLimitAction: 'Default' }),
    });
    await client.setSeedingLimits(plain.v1, { ratio: null });
    expect(server.limitsOf(plain.v1)).toMatchObject({ ratioLimit: '-1', seedingTimeLimit: '-2' });
  });

  it('reports the network interface', async () => {
    const { server, client } = await setUp(version);
    expect(await client.getNetworkBinding()).toBeUndefined();
    server.preferences.current_network_interface = 'tun0';
    expect(await client.getNetworkBinding()).toEqual({ interfaceName: 'tun0', isUp: false });
    server.interfaces.push('tun0');
    expect(await client.getNetworkBinding()).toEqual({ interfaceName: 'tun0', isUp: true });
  });

  it('fails when the torrent is rejected, or never shows up', async () => {
    const { server, client } = await setUp(version, { addTimeoutMs: 20 });
    await expect(client.add(file(makeTorrent('other').content))).rejects.toEqual(
      failure('bad_response'),
    );
    server.loseTorrents = true;
    await expect(client.add(magnet(plain.magnetUri))).rejects.toEqual(failure('bad_response'));
  });
});

describe('QbittorrentClient', () => {
  it('overrides defaults that would add the torrent stopped', async () => {
    const { server, client } = await setUp();
    await client.add(magnet(plain.magnetUri));
    expect(server.last('torrents/add')).toMatchObject({
      stopCondition: 'None',
      paused: 'false',
      stopped: 'false',
    });
  });

  it('follows an upgrade while it is running', async () => {
    const { server, client } = await setUp('4.6.7');
    await client.add(file(plain.content, { mode: 'metadata_only' }));
    await client.start(plain.v1);
    server.version = '5.3.1';
    server.expireSessions();
    server.update(plain.v1, { state: 'stoppedDL' });
    await client.start(plain.v1);
    expect((await client.listByTag('grab-1'))[0]?.status).toBe('stalled');
  });

  it('changes tags and the category', async () => {
    const { client } = await setUp();
    await client.add(file(plain.content, { tags: ['check'] }));
    await client.addTags(plain.v1, ['grab-1', 'other']);
    await client.removeTags(plain.v1, ['check']);
    await client.removeTags(plain.v1, []);
    await client.setCategory(plain.v1, 'arrhub-series');
    await client.setCategory(plain.v1, 'arrhub-series');
    expect(await client.listByTag('check')).toEqual([]);
    expect(await client.listByTag('grab-1')).toMatchObject([
      { category: 'arrhub-series', tags: ['grab-1', 'other'] },
    ]);
  });

  it('refuses a category or tag that qBittorrent would drop', async () => {
    const { server, client } = await setUp();
    await expect(client.add(magnet(plain.magnetUri, { category: 'a//b' }))).rejects.toEqual(
      failure('bad_response'),
    );
    await expect(client.add(magnet(plain.magnetUri, { tags: ['a,b'] }))).rejects.toEqual(
      failure('bad_response'),
    );
    await expect(client.listByTag('')).rejects.toEqual(failure('bad_response'));
    expect(server.count('torrents/add')).toBe(0);
  });

  it('ignores a hash it does not know, except for files', async () => {
    const { server, client } = await setUp();
    await client.setCategory(unknown, 'new');
    await client.addTags(unknown, ['a']);
    await client.removeTags(unknown, ['a']);
    await client.start(unknown);
    await client.remove(unknown, { deleteData: true });
    await client.setSeedingLimits(unknown, { ratio: 1 });
    expect(server.categories.size).toBe(0);
    await expect(client.getFiles(unknown)).rejects.toEqual(failure('not_found'));
    await expect(client.setWantedFiles(unknown, [0])).rejects.toEqual(failure('not_found'));
  });

  it('never acts on every torrent', async () => {
    const { server, client } = await setUp();
    await client.add(file(plain.content));
    await expect(client.remove('all', { deleteData: true })).rejects.toEqual(
      failure('bad_response'),
    );
    expect(server.torrents.size).toBe(1);
  });

  it('gives up on metadata that never arrives, or when told to stop', async () => {
    const { client } = await setUp();
    await client.add(magnet(plain.magnetUri, { mode: 'metadata_only' }));
    expect(await client.getFiles(plain.v1, { waitMs: 30 })).toBeUndefined();

    const controller = new AbortController();
    const waiting = client.getFiles(plain.v1, { waitMs: 60_000, signal: controller.signal });
    setTimeout(() => {
      controller.abort(new Error('told to stop'));
    }, 20);
    await expect(waiting).rejects.toThrow('told to stop');
  });

  it('keeps a shared sign-in going when one caller gives up', async () => {
    const { server, client } = await setUp();
    const controller = new AbortController();
    const first = client.listByTag('a', { signal: controller.signal });
    const second = client.listByTag('a');
    controller.abort(new Error('told to stop'));
    await expect(first).rejects.toThrow('told to stop');
    expect(await second).toEqual([]);
    expect(server.count('auth/login')).toBe(1);
  });

  it('says what went wrong with the connection', async () => {
    const { server, client } = await setUp('5.3.1', { timeoutMs: 100 });
    await client.test();
    for (const [broken, kind] of [
      [{ status: 500, body: '' }, 'unreachable'],
      [{ status: 403, body: '' }, 'auth'],
      [{ status: 404, body: '' }, 'bad_response'],
      [{ status: 302, body: '', location: 'http://other.test/' }, 'bad_response'],
      [{ status: 200, body: '<html>' }, 'bad_response'],
      [{ status: 200, body: '{}' }, 'bad_response'],
    ] as const) {
      server.broken = broken;
      await expect(client.listByTag('a')).rejects.toEqual(failure(kind));
      server.broken = undefined;
      await client.test();
    }
    server.hang = true;
    await expect(client.listByTag('a')).rejects.toEqual(failure('unreachable'));
    await server.stop();
    await expect(client.listByTag('a')).rejects.toEqual(failure('unreachable'));
  });

  it('keeps secrets out of its errors', async () => {
    const { server, client, baseUrl } = await setUp();
    const secrets = [server.password, 'session+/', plain.v1, 'mail-pw', 'passkey'];
    const link = `${plain.magnetUri}&tr=http%3A%2F%2Ft.test%2Fpasskey`;
    const errors: unknown[] = [];
    const attempt = async (work: () => Promise<unknown>) => {
      errors.push(
        await work().then(
          () => undefined,
          (error: unknown) => error,
        ),
      );
    };
    await client.test();
    // The fake repeats the request in its answer.
    for (const body of [link, JSON.stringify([link, server.password, 'mail-pw', 'session+/'])]) {
      for (const status of [200, 400, 500]) {
        server.broken = { status, body };
        await attempt(() => client.add(magnet(link)));
        await attempt(() => client.getNetworkBinding());
        await attempt(() => client.test());
      }
    }
    server.broken = undefined;
    await client.test();
    await attempt(() => client.add(magnet(`${link}\n${link}`)));
    await attempt(() => client.add(file(Buffer.from(link))));
    await attempt(() => client.add(file(makeTorrent('passkey').content)));
    await server.stop();
    await attempt(() => client.add(magnet(link)));
    expect(
      () => new QbittorrentClient({ baseUrl: baseUrl.replace('//', '//me:passkey@') }),
    ).toThrow(failure('auth'));

    expect(errors).not.toContain(undefined);
    const shown = inspect([errors, client], { depth: 10, showHidden: true });
    for (const secret of secrets) expect(shown).not.toContain(secret);
  });

  it('works behind a path, and without a password', async () => {
    const { server, baseUrl } = await setUp();
    server.basePath = '/qbt';
    server.open = true;
    await new QbittorrentClient({ baseUrl: `${baseUrl}/qbt` }).test();
    expect(server.count('app/webapiVersion')).toBe(1);
  });

  it('needs a web address', () => {
    for (const baseUrl of ['not an address', 'file:///etc']) {
      expect(() => new QbittorrentClient({ baseUrl })).toThrow(failure('bad_response'));
    }
  });
});
