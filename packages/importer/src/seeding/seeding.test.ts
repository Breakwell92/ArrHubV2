import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ImportResultIdSchema, IndexerIdSchema, InfoHashSchema } from '@arrhub/contracts';
import type { DownloadItem, Grab } from '@arrhub/contracts';
import { FakeDownloadClient } from '@arrhub/contracts/fakes';
import { openMemoryDatabase } from '@arrhub/db';
import type { Database } from '@arrhub/db';
import { grabTag } from '@arrhub/search';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SeedingCleaner } from './seeding.js';
import type { SeedTarget } from './seeding.js';

const hash = InfoHashSchema.parse('08ada5a7a6183aae1e09d831df6748d566095a10');
const releaseName = 'The.Matrix.1999.1080p.BluRay.x264-GRP';
const downloads = join('/data', 'torrents');
const library = join('/data', 'library');
const minute = 60_000;

let database: Database;
let client: FakeDownloadClient;
let grab: Grab;
let item: DownloadItem;
let target: SeedTarget;
let clock: number;

const make = () =>
  new SeedingCleaner({
    store: database,
    client: () => client,
    events: { publish: () => undefined },
    target: () => target,
    pathMappings: () => [],
    now: () => new Date(clock),
  });

const imported = (destinationPath: string) => {
  database.imports.finish({
    id: ImportResultIdSchema.parse(randomUUID()),
    downloadItemId: item.id,
    grabId: grab.id,
    titleId: item.titleId,
    status: 'imported',
    files: [{ sourcePath: join(downloads, 'a.mkv'), destinationPath, sizeBytes: 10 }],
    createdAt: item.createdAt,
  });
};

const removed = () => client.calls.filter(({ method }) => method === 'remove');

beforeEach(async () => {
  database = openMemoryDatabase();
  client = new FakeDownloadClient();
  target = { seedRatio: 1, seedMinutes: 60 };
  const title = database.titles.create({
    mediaType: 'film',
    title: 'The Matrix',
    year: 1999,
    externalIds: { tmdb: '603' },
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
    categories: [2000],
    attributes: {},
  });
  grab = database.grabs.create({
    titleId: title.id,
    releaseId: release.id,
    magnetUri: `magnet:?xt=urn:btih:${hash}`,
    infoHash: hash,
    status: 'grabbed',
  });
  item = database.downloads.create({
    grabId: grab.id,
    titleId: title.id,
    releaseId: release.id,
    infoHash: hash,
    torrentName: releaseName,
    sizeBytes: 10,
    downloadedBytes: 10,
    progress: 1,
    status: 'imported',
    downloadPath: downloads,
  });
  clock = Date.parse(item.createdAt);
  imported(join(library, 'The Matrix (1999).mkv'));
  await client.add({
    source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` },
    mode: 'start',
    category: 'arrhub-films',
    tags: [grabTag(grab.id)],
  });
  client.update(hash, { status: 'seeding', savePath: downloads, contentPath: downloads });
});

afterEach(() => {
  database.close();
});

describe('SeedingCleaner', () => {
  it('sets the target once, and removes the torrent with its data when qBittorrent stops it', async () => {
    const cleaner = make();
    await cleaner.check();
    await cleaner.check();
    expect(client.getSeedingLimits(hash)).toEqual({ ratio: 1, minutes: 60 });
    expect(client.calls.filter(({ method }) => method === 'setSeedingLimits')).toHaveLength(1);
    expect(removed()).toEqual([]);

    client.update(hash, { status: 'complete' });
    await cleaner.check();
    expect(removed()).toEqual([{ method: 'remove', args: [hash, { deleteData: true }] }]);
    expect(database.downloads.get(item.id)).toMatchObject({ status: 'imported' });
    expect(database.downloads.get(item.id)?.downloadPath).toBeUndefined();
    // Not asked about again.
    await cleaner.check();
    expect(client.calls.filter(({ method }) => method === 'listByTag')).toHaveLength(3);
  });

  it('removes a torrent that has seeded for the minutes since its import', async () => {
    target = { seedMinutes: 60 };
    const cleaner = make();
    clock += 59 * minute;
    await cleaner.check();
    expect(removed()).toEqual([]);
    clock += minute;
    await cleaner.check();
    expect(removed()).toHaveLength(1);
  });

  it('removes a torrent once qBittorrent says it reached the ratio or the seeding time', async () => {
    target = { seedRatio: 2, seedMinutes: 60 };
    const cleaner = make();
    client.update(hash, { ratio: 1.9, seedingSeconds: 59 * 60 });
    // qBittorrent's own seeding time wins over the time since the import.
    clock += 120 * minute;
    await cleaner.check();
    expect(removed()).toEqual([]);

    client.update(hash, { ratio: 2 });
    await cleaner.check();
    expect(removed()).toHaveLength(1);
  });

  it('removes a torrent that qBittorrent says has seeded long enough', async () => {
    target = { seedMinutes: 60 };
    client.update(hash, { seedingSeconds: 60 * 60 });
    await make().check();
    expect(removed()).toHaveLength(1);
  });

  it('keeps seeding without a target, and keeps the data when the library file is inside it', async () => {
    target = {};
    client.update(hash, { status: 'complete' });
    await make().check();
    expect(client.getSeedingLimits(hash)).toEqual({ ratio: null, minutes: null });
    expect(removed()).toEqual([]);

    target = { seedRatio: 1 };
    database.imports.finish({
      id: ImportResultIdSchema.parse(randomUUID()),
      downloadItemId: item.id,
      titleId: item.titleId,
      status: 'imported',
      files: [{ sourcePath: 'x', destinationPath: join(downloads, 'lib.mkv'), sizeBytes: 1 }],
      createdAt: item.createdAt,
    });
    await make().check();
    expect(removed()).toEqual([{ method: 'remove', args: [hash, { deleteData: false }] }]);
  });

  it('never touches a torrent outside its categories', async () => {
    client.update(hash, { status: 'complete', category: 'radarr' });
    await make().check();
    expect(removed()).toEqual([]);
    expect(client.calls.some(({ method }) => method === 'setSeedingLimits')).toBe(false);
  });

  it('forgets a torrent that is gone from qBittorrent', async () => {
    await client.remove(hash, { deleteData: false });
    await make().check();
    expect(database.downloads.get(item.id)?.downloadPath).toBeUndefined();
  });
});
