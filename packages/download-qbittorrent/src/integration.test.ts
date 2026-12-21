import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { PluginError } from '@arrhub/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QbittorrentClient } from './client.js';
import { throwawayUrl } from './testing/throwaway.js';
import { makeHybridTorrent, makeTorrent, type TestTorrent } from './testing/torrents.js';

// Skipped unless these are set. See test-server/compose.yaml, which has the rest of these values.
const { QBITTORRENT_TEST_URL: clientUrl, QBITTORRENT_TEST_PEER_URL: peerUrl } = process.env;
const login = { username: 'admin', password: 'arrhub-test' };
const peerAddress = '172.30.99.3:6881';

describe.skipIf(!clientUrl || !peerUrl)('with a real qBittorrent', () => {
  // Still runs when skipped, so it can't check the address here.
  const at = (address = 'http://localhost') =>
    new QbittorrentClient({ baseUrl: address, ...login, pollMs: 200 });
  const client = at(clientUrl);
  const peer = at(peerUrl);
  const run = randomBytes(4).toString('hex');
  const tag = `grab-${run}`;
  // A test of its own, so a torrent left by a failed test doesn't fail the next one too.
  const hybridTag = `hybrid-${run}`;
  const fileTag = `file-${run}`;
  const queueTag = `queue-${run}`;
  const category = `arrhub-${run}`;
  const plain = makeTorrent(`plain-${run}`);
  const hybrid = makeHybridTorrent(`hybrid-${run}`);
  const added: string[] = [];
  let ready = false;

  beforeAll(async () => {
    const addresses = [throwawayUrl(clientUrl ?? ''), throwawayUrl(peerUrl ?? '')];
    await Promise.all([waitFor(client), waitFor(peer)]);
    for (const address of addresses) {
      const { body } = await raw(address, 'torrents/info');
      if (body !== '[]') throw new Error('This qBittorrent has torrents, so it is not a throwaway');
    }
    ready = true;
  }, 90_000);

  afterAll(async () => {
    if (!ready || !clientUrl) return;
    for (const hash of added) {
      await client.remove(hash, { deleteData: true });
      await peer.remove(hash, { deleteData: true });
    }
    await raw(clientUrl, 'torrents/removeCategories', { categories: category });
    await raw(clientUrl, 'torrents/deleteTags', {
      tags: [tag, hybridTag, fileTag, queueTag].join(','),
    });
  }, 30_000);

  /** The peer has the torrent but none of its files, which is enough to pass on the metadata. */
  async function addFromPeer(torrent: TestTorrent, tags = [tag]): Promise<string> {
    added.push(torrent.v1);
    await peer.add({
      source: { kind: 'file', content: torrent.content },
      mode: 'start',
      tags: [],
    });
    const { alreadyPresent } = await client.add({
      source: { kind: 'magnet', magnetUri: `${torrent.magnetUri}&x.pe=${peerAddress}` },
      mode: 'metadata_only',
      category,
      tags,
    });
    expect(alreadyPresent).toBe(false);
    // `add` may already return a hybrid's later id, so always use the hash from the magnet link.
    return torrent.v1;
  }

  it('signs in again after the session expires', async () => {
    const address = clientUrl ?? '';
    const cookie = await signIn(address);
    expect((await raw(address, 'app/version', undefined, cookie)).status).toBe(200);
    await client.listByTag(tag);
    // The server's sessions last three seconds.
    await sleep(4000);
    expect((await raw(address, 'app/version', undefined, cookie)).status).toBe(403);
    expect(await client.listByTag(tag)).toEqual([]);
  }, 30_000);

  it('refuses a wrong password', async () => {
    const wrong = new QbittorrentClient({ baseUrl: clientUrl ?? '', ...login, password: 'wrong' });
    await expect(wrong.test()).rejects.toMatchObject({ kind: 'auth' });
  });

  it('gets the files of a magnet link, then sets it up and starts it', async () => {
    const hash = await addFromPeer(plain);
    const files = await client.getFiles(hash, { waitMs: 90_000 });
    expect(files).toEqual(plain.files.map((file, index) => ({ ...file, index, wanted: true })));
    expect(await client.listByTag(tag)).toMatchObject([
      { infoHash: hash, category, tags: [tag], savePath: '/downloads' },
    ]);
    // qBittorrent stops it by reloading it, and checks it again before it shows as stopped.
    await settles(/^paused$/);

    await client.setWantedFiles(hash, [1]);
    expect((await client.getFiles(hash))?.map(({ wanted }) => wanted)).toEqual([false, true]);

    await client.setSeedingLimits(hash, { ratio: 1.5, minutes: 60 });
    const { body } = await raw(clientUrl ?? '', 'torrents/info');
    expect(JSON.parse(body)).toMatchObject([{ ratio_limit: 1.5, seeding_time_limit: 60 }]);

    await client.addTags(hash, ['extra']);
    await client.removeTags(hash, ['extra']);
    expect((await client.listByTag(tag))[0]?.tags).toEqual([tag]);

    await client.start(hash);
    await settles(/^(downloading|stalled)$/);

    const again = await client.add({
      source: { kind: 'file', content: plain.content },
      mode: 'start',
      tags: ['ignored'],
    });
    expect(again).toEqual({ infoHash: hash, alreadyPresent: true });
    await client.remove(hash, { deleteData: true });
    expect(await client.listByTag(tag)).toEqual([]);
  }, 120_000);

  it('still finds a hybrid torrent by the hash it was added with', async () => {
    const hash = await addFromPeer(hybrid, [hybridTag]);
    expect(await client.getFiles(hash, { waitMs: 90_000 })).toEqual([
      { ...hybrid.files[0], index: 0, wanted: true },
    ]);
    await settles(/^paused$/, hybridTag);
    await client.remove(hash, { deleteData: true });
    expect(await client.listByTag(hybridTag)).toEqual([]);
  }, 120_000);

  it('gives up on metadata that never arrives', async () => {
    const hash = randomBytes(20).toString('hex');
    added.push(hash);
    await client.add({
      source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` },
      mode: 'metadata_only',
      tags: [tag],
    });
    expect(await client.getFiles(hash, { waitMs: 1000 })).toBeUndefined();
    await client.remove(hash, { deleteData: true });
    await expect(client.getFiles(hash)).rejects.toMatchObject({ kind: 'not_found' });
  }, 30_000);

  it('stops a torrent file at once, and rejects a broken one', async () => {
    const { content, v1 } = makeTorrent(`file-${run}`);
    added.push(v1);
    await client.add({ source: { kind: 'file', content }, mode: 'metadata_only', tags: [fileTag] });
    expect(await client.getFiles(v1)).toHaveLength(2);
    await settles(/^paused$/, fileTag);
    await client.remove(v1, { deleteData: true });

    // It has an info hash, but nothing else a torrent needs.
    const broken = Buffer.from('d4:infod6:pieces0:ee');
    await expect(
      client.add({ source: { kind: 'file', content: broken }, mode: 'start', tags: [tag] }),
    ).rejects.toMatchObject({ kind: 'bad_response' });
  }, 30_000);

  /** Waits for the tag's one torrent to reach a status, and names qBittorrent's states if not. */
  async function settles(status: RegExp, byTag = tag): Promise<void> {
    const end = Date.now() + 30_000;
    let seen: string[] = [];
    while (Date.now() < end) {
      const statuses = (await client.listByTag(byTag)).map((item) => item.status);
      if (statuses.length === 1 && status.test(statuses[0] ?? '')) {
        // Shows in the CI log what qBittorrent went through on the way.
        if (seen.length > 0) console.info(`${byTag} was ${seen.join(', ')} first`);
        return;
      }
      const { body } = await raw(clientUrl ?? '', 'torrents/info');
      seen = (JSON.parse(body) as { hash: string; state: string }[]).map(
        (torrent) => `${torrent.hash.slice(0, 8)}: ${torrent.state}`,
      );
      await sleep(250);
    }
    throw new Error(`${byTag} never reached ${String(status)}. States: ${seen.join(', ')}`);
  }

  it('reports a torrent waiting for a download slot as queued', async () => {
    const address = clientUrl ?? '';
    const setQueue = (prefs: object) =>
      raw(address, 'app/setPreferences', { json: JSON.stringify(prefs) });
    await setQueue({
      queueing_enabled: true,
      max_active_downloads: 1,
      max_active_torrents: 1,
      dont_count_slow_torrents: false,
    });
    try {
      const first = makeTorrent(`queue-a-${run}`);
      const second = makeTorrent(`queue-b-${run}`);
      for (const { content, v1 } of [first, second]) {
        added.push(v1);
        await client.add({
          source: { kind: 'file', content },
          mode: 'start',
          category,
          tags: [queueTag],
        });
      }
      const end = Date.now() + 30_000;
      let statuses: string[] = [];
      while (Date.now() < end) {
        statuses = (await client.listByTag(queueTag)).map(({ status }) => status).sort();
        if (
          statuses.includes('queued') &&
          statuses.some((s) => /^(downloading|stalled)$/.test(s))
        ) {
          break;
        }
        await sleep(250);
      }
      expect(statuses).toContain('queued');
      for (const { v1 } of [first, second]) await client.remove(v1, { deleteData: true });
    } finally {
      await setQueue({ queueing_enabled: false });
    }
  }, 60_000);

  it('reports the network interface', async () => {
    expect(await client.getNetworkBinding()).toEqual({ interfaceName: 'eth0', isUp: true });
  });
});

async function waitFor(client: QbittorrentClient): Promise<void> {
  const end = Date.now() + 60_000;
  for (;;) {
    try {
      await client.test();
      return;
    } catch (error) {
      // Only wait while it starts. Trying a wrong password again would get us banned.
      const isStarting = error instanceof PluginError && error.kind === 'unreachable';
      if (!isStarting || Date.now() > end) throw error;
      await sleep(500);
    }
  }
}

async function signIn(address: string): Promise<string> {
  const response = await fetch(new URL('api/v2/auth/login', address), {
    method: 'POST',
    body: new URLSearchParams(login),
  });
  return response.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

/** Asks without the client, to check what it did. */
async function raw(
  address: string,
  path: string,
  form?: Record<string, string>,
  cookie?: string,
): Promise<{ status: number; body: string }> {
  const response = await fetch(new URL(`api/v2/${path}`, address), {
    headers: { cookie: cookie ?? (await signIn(address)) },
    ...(form && { method: 'POST', body: new URLSearchParams(form) }),
  });
  return { status: response.status, body: await response.text() };
}
