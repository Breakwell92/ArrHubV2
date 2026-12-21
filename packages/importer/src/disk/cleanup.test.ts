import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ImportResultIdSchema,
  IndexerIdSchema,
  InfoHashSchema,
  PluginError,
} from '@arrhub/contracts';
import type { DownloadItem, InfoHash, TitleId } from '@arrhub/contracts';
import { FakeDownloadClient } from '@arrhub/contracts/fakes';
import { openMemoryDatabase } from '@arrhub/db';
import type { Database } from '@arrhub/db';
import { grabTag } from '@arrhub/search';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SeedTarget } from '../seeding/seeding.js';
import { CleanupAdvisor, seedingDone } from './cleanup.js';
import type { FileFacts } from './cleanup.js';

const gb = 1024 ** 3;
const minute = 60_000;

let temp: string;
let media: string;
let downloads: string;
let database: Database;
let client: FakeDownloadClient | undefined;
let target: SeedTarget;
let titleId: TitleId;
let clock: number;
/** Files the torrent rule reads, by path. Absent ones aren't there. */
let facts: Map<string, FileFacts>;
let hashCount = 0;

const advisor = (readDisk = false) =>
  new CleanupAdvisor({
    store: database,
    client: () => client,
    settings: () => ({ target, pathMappings: [], mediaRoots: [media] }),
    ...(!readDisk && { readFile: (path: string) => Promise.resolve(facts.get(path)) }),
    now: () => new Date(clock),
  });

/** A download of the title, imported at `importedAt` into `paths`. */
const addImport = (
  paths: string[],
  importedAt: string,
  { sizeBytes = 10 * gb }: { sizeBytes?: number } = {},
): DownloadItem & { infoHash: InfoHash } => {
  hashCount += 1;
  const infoHash = InfoHashSchema.parse(hashCount.toString(16).padStart(40, '0'));
  const releaseName = `Heat.1995.Release.${String(hashCount)}-GRP`;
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
    indexerId: IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01'),
    downloadUrl: `magnet:?xt=urn:btih:${infoHash}`,
    infoHash,
    sizeBytes,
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
    sizeBytes,
    downloadedBytes: sizeBytes,
    progress: 1,
    status: 'imported',
    downloadPath: join(downloads, releaseName),
  });
  database.imports.finish({
    id: ImportResultIdSchema.parse(randomUUID()),
    downloadItemId: item.id,
    grabId: grab.id,
    titleId,
    status: 'imported',
    files: paths.map((destinationPath) => ({
      sourcePath: join(downloads, releaseName, 'a.mkv'),
      destinationPath,
      sizeBytes,
    })),
    createdAt: importedAt,
  });
  return { ...item, infoHash };
};

/** Puts a download's torrent in qBittorrent. */
const seed = async (
  item: DownloadItem,
  status: 'seeding' | 'complete',
  category = 'arrhub-films',
) => {
  if (!client) throw new Error('no client');
  await client.add({
    source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${item.infoHash}` },
    mode: 'start',
    category,
    tags: [grabTag(item.grabId)],
  });
  const content = item.downloadPath ?? downloads;
  client.update(item.infoHash, {
    status,
    sizeBytes: item.sizeBytes,
    savePath: downloads,
    contentPath: content,
  });
};

const libraryFile = (path: string, sizeBytes = 10 * gb) =>
  database.files.create({ titleId, episodeIds: [], path, sizeBytes });

beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'arrhub-cleanup-'));
  media = join(temp, 'media');
  downloads = join(temp, 'downloads');
  await mkdir(join(media, 'Heat (1995)'), { recursive: true });
  database = openMemoryDatabase();
  client = new FakeDownloadClient();
  target = { seedRatio: 1 };
  facts = new Map();
  hashCount = 0;
  titleId = database.titles.create({
    mediaType: 'film',
    title: 'Heat',
    year: 1995,
    externalIds: { tmdb: '949' },
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
  }).id;
  clock = Date.parse('2026-12-20T12:00:00.000Z');
});

afterEach(async () => {
  database.close();
  await rm(temp, { recursive: true, force: true });
});

describe('seedingDone', () => {
  const now = new Date('2026-12-20T12:00:00.000Z');
  const since = new Date(now.getTime() - 90 * minute);

  it('reads the target as the seeding job does', () => {
    expect(seedingDone({ status: 'seeding', ratio: 0.5 }, { seedRatio: 1 }, since, now)).toBe(
      undefined,
    );
    expect(seedingDone({ status: 'seeding', ratio: 1.25 }, { seedRatio: 1 }, since, now)).toBe(
      'It has seeded to a ratio of 1.25, past the target of 1',
    );
    expect(seedingDone({ status: 'seeding' }, { seedMinutes: 60 }, since, now)).toBe(
      'It has seeded for 1.5 hours, past the target of 1 hours',
    );
    expect(
      seedingDone({ status: 'seeding', seedingSeconds: 1800 }, { seedMinutes: 60 }, since, now),
    ).toBeUndefined();
  });

  it('keeps a torrent seeding with no target, until qBittorrent stops it', () => {
    expect(seedingDone({ status: 'seeding', ratio: 9 }, {}, since, now)).toBeUndefined();
    expect(seedingDone({ status: 'complete' }, {}, since, now)).toBe(
      'qBittorrent has stopped seeding it',
    );
    expect(seedingDone({ status: 'downloading' }, {}, since, now)).toBeUndefined();
  });
});

describe('finished torrent suggestions', () => {
  it('suggests an imported torrent past the seed target, and removes nothing', async () => {
    const path = join(media, 'Heat (1995)', 'Heat (1995).mkv');
    const item = addImport([path], '2026-12-19T12:00:00.000Z');
    libraryFile(path);
    await seed(item, 'seeding');
    client?.update(item.infoHash, { ratio: 0.4, seedingSeconds: 3600 });

    expect((await advisor().suggest()).items).toEqual([]);

    client?.update(item.infoHash, { ratio: 1.2 });
    const { items, reclaimableBytes, warnings } = await advisor().suggest();
    expect(items).toEqual([
      {
        kind: 'seeded_torrent',
        id: `seeded_torrent:${item.id}`,
        titleId,
        titleName: 'Heat',
        reason: 'It has seeded to a ratio of 1.20, past the target of 1. Its library files stay.',
        reclaimableBytes: 10 * gb,
        downloadItemId: item.id,
        torrentName: item.torrentName,
        ratio: 1.2,
        seedingSeconds: 3600,
      },
    ]);
    expect(reclaimableBytes).toBe(10 * gb);
    expect(warnings).toEqual([]);
    // A suggestion only.
    expect(client?.calls.map(({ method }) => method)).not.toContain('remove');
    expect(database.downloads.get(item.id)?.downloadPath).toBe(item.downloadPath);
  });

  it('suggests a stopped torrent when there is no target', async () => {
    target = {};
    const item = addImport([join(media, 'Heat (1995)', 'Heat.mkv')], '2026-12-19T12:00:00.000Z');
    await seed(item, 'seeding');
    expect((await advisor().suggest()).items).toEqual([]);
    client?.update(item.infoHash, { status: 'complete' });
    expect((await advisor().suggest()).items.map(({ reason }) => reason)).toEqual([
      'qBittorrent has stopped seeding it. Its library files stay.',
    ]);
  });

  it('leaves out a torrent that would free nothing, or would take a library file with it', async () => {
    target = {};
    const linked = join(media, 'Heat (1995)', 'Heat.mkv');
    const hardLinked = addImport([linked], '2026-12-19T12:00:00.000Z');
    await seed(hardLinked, 'complete');
    libraryFile(linked);
    facts.set(linked, { isFile: true, sizeBytes: 10 * gb, links: 2 });

    const inData = join(downloads, 'Heat.1995.Release.2-GRP', 'Heat.mkv');
    const insideData = addImport([inData], '2026-12-19T13:00:00.000Z');
    await seed(insideData, 'complete');
    libraryFile(inData);
    expect((await advisor().suggest()).items).toEqual([]);

    // Half the data is hard-linked, so half would be freed.
    facts.set(linked, { isFile: true, sizeBytes: 5 * gb, links: 2 });
    const half = addImport([linked], '2026-12-19T14:00:00.000Z', { sizeBytes: 5 * gb });
    await seed(half, 'complete');
    client?.update(half.infoHash, { sizeBytes: 10 * gb });
    expect((await advisor().suggest()).items).toMatchObject([
      { downloadItemId: half.id, reclaimableBytes: 5 * gb },
    ]);
  });

  it('never suggests a torrent outside its categories', async () => {
    target = {};
    const item = addImport([join(media, 'Heat (1995)', 'Heat.mkv')], '2026-12-19T12:00:00.000Z');
    await seed(item, 'complete', 'radarr');
    expect((await advisor().suggest()).items).toEqual([]);
  });

  it('says when qBittorrent could not be asked', async () => {
    const item = addImport([join(media, 'Heat (1995)', 'Heat.mkv')], '2026-12-19T12:00:00.000Z');
    await seed(item, 'complete');
    client?.fail('listByTag', new PluginError('unreachable', 'connection refused'));
    expect((await advisor().suggest()).warnings).toEqual([
      "qBittorrent didn't answer, so finished torrents were not checked: connection refused",
    ]);
    client = undefined;
    expect((await advisor().suggest()).warnings).toEqual([
      'No download client is set up, so finished torrents were not checked',
    ]);
  });
});

describe('superseded file suggestions', () => {
  const folder = () => join(media, 'Heat (1995)');

  it('suggests an old file a later import replaced, still on disk', async () => {
    const oldPath = join(folder(), 'Heat (1995) 720p.mkv');
    const newPath = join(folder(), 'Heat (1995) 2160p.mkv');
    await writeFile(oldPath, 'old copy');
    await writeFile(newPath, 'new copy');
    addImport([oldPath], '2026-12-01T12:00:00.000Z');
    addImport([newPath], '2026-12-10T12:00:00.000Z');
    libraryFile(newPath);
    client = undefined;

    const { items, reclaimableBytes } = await advisor(true).suggest();
    expect(items).toEqual([
      {
        kind: 'superseded_file',
        id: `superseded_file:${oldPath}`,
        titleId,
        titleName: 'Heat',
        reason: 'A later import replaced it, but the old file is still on disk',
        reclaimableBytes: 8,
        path: oldPath,
        replacedAt: '2026-12-10T12:00:00.000Z',
      },
    ]);
    expect(reclaimableBytes).toBe(8);
    // A suggestion only.
    expect(await stat(oldPath)).toBeTruthy();
  });

  it('leaves out a file still in the library, one gone from disk, and the latest import', async () => {
    const kept = join(folder(), 'Heat kept.mkv');
    const gone = join(folder(), 'Heat gone.mkv');
    const latest = join(folder(), 'Heat latest.mkv');
    await writeFile(kept, 'x');
    await writeFile(latest, 'x');
    addImport([kept, gone], '2026-12-01T12:00:00.000Z');
    addImport([latest], '2026-12-10T12:00:00.000Z');
    libraryFile(kept);
    client = undefined;
    expect((await advisor(true).suggest()).items).toEqual([]);
  });

  it('never suggests a file outside the media roots', async () => {
    const outside = join(temp, 'Heat elsewhere.mkv');
    await writeFile(outside, 'x');
    addImport([outside], '2026-12-01T12:00:00.000Z');
    addImport([join(folder(), 'Heat.mkv')], '2026-12-10T12:00:00.000Z');
    client = undefined;
    expect((await advisor(true).suggest()).items).toEqual([]);
  });

  it('forgets the files of a title that is no longer in the library', async () => {
    const oldPath = join(folder(), 'Heat old.mkv');
    await writeFile(oldPath, 'x');
    addImport([oldPath], '2026-12-01T12:00:00.000Z');
    addImport([join(folder(), 'Heat.mkv')], '2026-12-10T12:00:00.000Z');
    client = undefined;
    expect((await advisor(true).suggest()).items).toHaveLength(1);
    database.titles.delete(titleId);
    expect((await advisor(true).suggest()).items).toEqual([]);
  });
});
