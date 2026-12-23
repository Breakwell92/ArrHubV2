import type { Search } from '@arrhub/contracts';
import { FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fileCheckTag } from '@arrhub/search';
import { fileListTag } from '@arrhub/language';
import { fileListSweepJob } from './orchestrator.js';
import { indexerId, result, startSearchServer } from './testing.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const raw = '[Ohys-Raws] Frieren - 01 (1080p)';
const dual = '[Arid] Frieren - 01 (1080p) [Dual-Audio]';
const dualHash = Buffer.from(dual).toString('hex').slice(0, 40);
const gb = 1024 ** 3;

/** A server with one anime, Frieren, and an indexer that finds a raw and a dual audio release. */
const start = async () => {
  const server = await startSearchServer();
  cleanups.push(() => server.app.close());
  const { registry, database } = server;
  registry.indexers.remove(indexerId);
  registry.indexers.register(
    new FakeIndexerProvider({
      indexerId,
      capabilities: {
        categories: [{ id: 5070, name: 'Anime', mediaTypes: ['anime'], platforms: [] }],
        filmIds: [],
        episodeIds: [],
      },
      results: [raw, dual].map((name) => ({ ...result(name, 1.2), categories: [5070] })),
    }),
  );
  // No preference of its own, so it follows the anime default: English preferred.
  const anime = database.titles.create({
    mediaType: 'anime',
    title: 'Frieren',
    runtimeMinutes: 24,
    alternativeTitles: [],
    externalIds: { anilist: '154587' },
    monitored: true,
    waitForMatch: false,
  });
  database.seasons.upsert(anime.id, [{ seasonNumber: 1, monitored: true, episodeCount: 1 }]);
  const [episode] = database.episodes.upsert(anime.id, [
    { seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1, monitored: true },
  ]);
  if (!episode) throw new Error('no episode');
  return { ...server, anime, episode };
};

describe('the language filter in a search', () => {
  it('rejects a Japanese-only raw under English preferred and keeps a dual audio release', async () => {
    const { send, finished, anime, episode } = await start();
    const started = await send('POST', '/api/searches', {
      titleId: anime.id,
      episodeId: episode.id,
    });
    expect(started.status).toBe(202);
    const search = await finished((started.body as Search).id);
    const names = new Map(search.releases.map((r) => [r.id, r]));

    expect(search.rejected.map((r) => [names.get(r.releaseId)?.releaseName, r.code])).toEqual([
      [raw, 'language'],
    ]);
    expect(search.rejected[0]?.reason).toMatch(/^Japanese audio .*: not English preferred$/);
    expect(search.entries.map((e) => names.get(e.releaseId)?.releaseName)).toEqual([dual]);
    // Each judged release carries its verdict and how it meets the preference.
    const [entry] = search.entries;
    expect(entry?.verdict?.audioLanguages).toEqual(['ja', 'en']);
    expect(names.get(entry?.releaseId ?? ('' as never))).toMatchObject({
      languageMatch: 'match',
      verdict: { decidingStage: 'release_name' },
    });
  });

  it('looks inside an unsure pick before grabbing it, and grabs the same torrent', async () => {
    const { send, database, client, adds, anime, episode } = await start();
    client.setFiles(dualHash, [
      { path: 'Frieren - 01.mkv', sizeBytes: gb },
      { path: 'Frieren - 01.jpn.mka', sizeBytes: 1 },
      { path: 'Frieren - 01.eng.mka', sizeBytes: 1 },
    ]);
    await send('POST', '/api/searches/automatic', { titleId: anime.id, episodeId: episode.id });
    await vi.waitFor(() => {
      expect(database.grabs.list({ titleId: anime.id })).toEqual([
        expect.objectContaining({ status: 'sent', infoHash: dualHash }),
      ]);
    });
    // Added once, stopped, for its file list; then the grab's, not added again. It stays
    // stopped until its file types are checked.
    expect(adds()).toEqual([expect.objectContaining({ mode: 'metadata_only' })]);
    const calls = client.calls.map(({ method, args }) => [method, args[1]]);
    expect(calls).toContainEqual(['removeTags', ['arrhub-file-list']]);
    expect(calls.map(([method]) => method)).not.toContain('start');
    expect(await client.listByTag(fileCheckTag)).toEqual([
      expect.objectContaining({ infoHash: dualHash, status: 'paused' }),
    ]);
    expect(database.attention.listOpen(anime.id)).toEqual([]);
  });

  it('holds the dual audio release for Needs attention while it stays unsure', async () => {
    const { send, database, client, anime, episode } = await start();
    client.setFiles(dualHash, [{ path: 'Frieren - 01.mkv', sizeBytes: gb }]);
    await send('POST', '/api/searches/automatic', { titleId: anime.id, episodeId: episode.id });
    await vi.waitFor(() => {
      expect(database.attention.listOpen(anime.id)).toEqual([
        expect.objectContaining({ kind: 'low_confidence', confidence: 0.7 }),
      ]);
    });
    expect(database.grabs.list({ titleId: anime.id })).toEqual([]);
    // The torrent added for the look is gone again.
    expect(client.calls.map(({ method }) => method)).toContain('remove');
  });

  it('adds nothing to qBittorrent to look inside a torrent while the VPN check fails', async () => {
    const { send, database, client, world, anime, episode } = await start();
    client.setFiles(dualHash, [{ path: 'Frieren - 01.mkv', sizeBytes: gb }]);
    await send('PATCH', '/api/download-client', { vpnInterface: 'wg0' });
    world.binding = { ...world.binding, interfaceId: '' };
    await send('POST', '/api/searches/automatic', { titleId: anime.id, episodeId: episode.id });
    await vi.waitFor(() => {
      expect(database.attention.listOpen(anime.id)).toEqual([
        expect.objectContaining({ kind: 'low_confidence', confidence: 0.7 }),
      ]);
    });
    const [item] = database.attention.listOpen(anime.id);
    expect(item?.message).toContain('The torrent was not checked, as the VPN check failed: ');
    expect(client.calls.map(({ method }) => method)).not.toContain('add');
  });
});

describe('torrents the file list stage leaves behind', () => {
  const leftover = '0123456789abcdef0123456789abcdef01234567';
  const listed = async (client: Awaited<ReturnType<typeof start>>['client']) =>
    (await client.listByTag(fileListTag)).map(({ infoHash }) => infoHash);

  it('removes them at startup and every few minutes, even while the VPN check fails', async () => {
    const { send, client, world, jobs } = await start();
    await send('PATCH', '/api/download-client', { vpnInterface: 'wg0' });
    world.binding = { ...world.binding, interfaceId: '' };
    const add = () =>
      client.add({
        source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${leftover}` },
        mode: 'metadata_only',
        tags: [fileListTag],
      });
    await client.add({
      source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${dualHash}` },
      mode: 'start',
      tags: ['arrhub-grab-1'],
    });

    await add();
    expect(jobs.runNow(`${fileListSweepJob}.startup`)).toBe(true);
    await vi.waitFor(async () => {
      expect(await listed(client)).toEqual([]);
    });
    await add();
    expect(jobs.runNow(fileListSweepJob)).toBe(true);
    await vi.waitFor(async () => {
      expect(await listed(client)).toEqual([]);
    });
    expect(client.calls.filter(({ method }) => method === 'remove')).toEqual([
      { method: 'remove', args: [leftover, { deleteData: true }] },
      { method: 'remove', args: [leftover, { deleteData: true }] },
    ]);
    // Only the file list stage's own tag.
    expect((await client.listByTag('arrhub-grab-1')).map(({ infoHash }) => infoHash)).toEqual([
      dualHash,
    ]);
  });

  it('drops the torrent held for a grab at once when the grab fails', async () => {
    const { send, database, client, world, anime, episode } = await start();
    client.setFiles(dualHash, [
      { path: 'Frieren - 01.mkv', sizeBytes: gb },
      { path: 'Frieren - 01.jpn.mka', sizeBytes: 1 },
      { path: 'Frieren - 01.eng.mka', sizeBytes: 1 },
    ]);
    await send('PATCH', '/api/download-client', { vpnInterface: 'wg0' });
    // The VPN passes for the language check and its look inside the torrent, then goes down
    // before the grab.
    const up = world.binding;
    const down = { ...up, interfaceId: '' };
    let checks = 0;
    Object.defineProperty(world, 'binding', { get: () => (++checks > 2 ? down : up) });

    await send('POST', '/api/searches/automatic', { titleId: anime.id, episodeId: episode.id });
    await vi.waitFor(() => {
      expect(client.calls).toContainEqual({
        method: 'remove',
        args: [dualHash, { deleteData: true }],
      });
    });
    expect(client.calls.filter(({ method }) => method === 'add')).toHaveLength(1);
    expect(await listed(client)).toEqual([]);
    expect(database.grabs.list({ titleId: anime.id })).toEqual([]);
    // Sure enough to grab: the grab failed, not the language check.
    expect(checks).toBe(3);
    expect(database.attention.listOpen(anime.id)).toEqual([]);
  });
});
