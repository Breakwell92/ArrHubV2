import { IndexerIdSchema, InfoHashSchema, PluginError } from '@arrhub/contracts';
import type { Grab, SearchTarget } from '@arrhub/contracts';
import { FakeDownloadClient } from '@arrhub/contracts/fakes';
import { openMemoryDatabase } from '@arrhub/db';
import type { Database } from '@arrhub/db';
import { fileCheckTag, grabTag } from '@arrhub/search';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FailureHandler } from '../failures/failures.js';
import { FileTypeCheck } from './check.js';

const hash = InfoHashSchema.parse('08ada5a7a6183aae1e09d831df6748d566095a10');
const releaseName = 'Show.S01E10.1080p.WEB-DL-GRP';

let database: Database;
let client: FakeDownloadClient;
let searches: SearchTarget[];
let check: FileTypeCheck;

beforeEach(() => {
  database = openMemoryDatabase();
  client = new FakeDownloadClient();
  searches = [];
  const shared = { store: database, client: () => client };
  const failures = new FailureHandler({
    ...shared,
    events: { publish: () => undefined },
    searchAgain: (target) => searches.push(target),
  });
  check = new FileTypeCheck({ ...shared, failures });
});

afterEach(() => {
  database.close();
});

const addGrab = (tmdb = '1'): Grab => {
  const title = database.titles.create({
    mediaType: 'series',
    title: 'Show',
    externalIds: { tmdb },
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
  });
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
    titleId: title.id,
    releaseName,
    indexerId: IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01'),
    downloadUrl: `magnet:?xt=urn:btih:${hash}`,
    infoHash: hash,
    sizeBytes: 10,
    categories: [5000],
    attributes: {},
  });
  return database.grabs.create({
    titleId: title.id,
    releaseId: release.id,
    magnetUri: `magnet:?xt=urn:btih:${hash}`,
    infoHash: hash,
    status: 'sent',
  });
};

/** As the grab adds it: stops when its file list arrives. */
const addTorrent = (grab: Grab, category = 'arrhub-series', waiting = true) =>
  client.add({
    source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` },
    mode: waiting ? 'metadata_only' : 'start',
    category,
    tags: [grabTag(grab.id), ...(waiting ? [fileCheckTag] : [])],
  });
const setFiles = (...paths: string[]) => {
  client.setFiles(
    hash,
    paths.map((path) => ({ path, sizeBytes: 5 })),
  );
};
const torrentOf = async (grab: Grab) => (await client.listByTag(grabTag(grab.id)))[0];
const called = (method: string) => client.calls.filter((call) => call.method === method);

describe('FileTypeCheck', () => {
  it('waits for the file list, then leaves out unwanted files and starts the torrent', async () => {
    const grab = addGrab();
    await addTorrent(grab);
    await check.check();
    expect(called('start')).toEqual([]);

    setFiles('Show/ep.mkv', 'Show/codec.exe', 'Show/ep.srt');
    await check.check();
    expect((await client.getFiles(hash))?.map(({ wanted }) => wanted)).toEqual([true, false, true]);
    expect(await torrentOf(grab)).toMatchObject({
      status: 'downloading',
      tags: [grabTag(grab.id)],
    });
    const methods = client.calls.map(({ method }) => method);
    expect(methods.indexOf('setWantedFiles')).toBeLessThan(methods.indexOf('start'));

    const looks = called('getFiles').length;
    await check.check();
    expect(called('getFiles')).toHaveLength(looks);
  });

  it('removes a program posing as an episode, blocklists it and searches again', async () => {
    const grab = addGrab();
    await addTorrent(grab);
    setFiles('Show.S01E10.mkv.exe');
    await check.check();
    expect(called('start')).toEqual([]);
    expect(called('remove')).toEqual([{ method: 'remove', args: [hash, { deleteData: true }] }]);
    expect(database.grabs.get(grab.id)).toMatchObject({
      status: 'failed',
      error: 'It has no video files, only .exe',
    });
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({ releaseName, reason: 'wrong_release' }),
    ]);
    expect(searches).toEqual([{ titleId: grab.titleId }]);
  });

  it('starts it only once qBittorrent has stopped it', async () => {
    const grab = addGrab();
    await addTorrent(grab);
    setFiles('ep.mkv');
    client.update(hash, { status: 'checking' });
    await check.check();
    expect(called('start')).toEqual([]);
    client.update(hash, { status: 'paused' });
    await check.check();
    expect(await torrentOf(grab)).toMatchObject({ status: 'downloading' });
  });

  it('tries again when qBittorrent fails to answer', async () => {
    const grab = addGrab();
    await addTorrent(grab);
    setFiles('ep.mkv');
    client.fail('start', new PluginError('unreachable', 'down'));
    await check.check();
    expect((await torrentOf(grab))?.tags).toContain(fileCheckTag);
    client.recover('start');
    await check.check();
    expect(await torrentOf(grab)).toMatchObject({ status: 'downloading' });
  });

  it('checks one already downloading, without starting one the user paused', async () => {
    const grab = addGrab();
    await addTorrent(grab, 'arrhub-series', false);
    setFiles('ep.mkv', 'x.exe');
    client.update(hash, { status: 'paused' });
    await check.check();
    expect((await client.getFiles(hash))?.map(({ wanted }) => wanted)).toEqual([true, false]);
    expect(called('start')).toEqual([]);
  });

  it("never touches another app's torrent, but handles its own in any category", async () => {
    const grab = addGrab();
    await addTorrent(grab, 'tv-sonarr', false);
    setFiles('x.exe');
    await check.check();
    expect(called('remove')).toEqual([]);
    expect(database.grabs.get(grab.id)?.status).toBe('sent');

    await client.remove(hash, { deleteData: false });
    const own = addGrab('2');
    await addTorrent(own, 'films');
    await check.check();
    expect(await torrentOf(own)).toBeUndefined();
    expect(database.grabs.get(own.id)?.status).toBe('failed');
  });
});
