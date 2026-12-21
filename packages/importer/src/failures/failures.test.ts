import { IndexerIdSchema, InfoHashSchema, PluginError } from '@arrhub/contracts';
import type { Grab, Release, SearchTarget, ServerEvent, Title } from '@arrhub/contracts';
import { FakeDownloadClient } from '@arrhub/contracts/fakes';
import { openMemoryDatabase } from '@arrhub/db';
import type { Database } from '@arrhub/db';
import { grabTag } from '@arrhub/search';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FailureError, FailureHandler, failureTimeouts, targetOf } from './failures.js';
import type { FailureDeps } from './ports.js';

const hash = InfoHashSchema.parse('08ada5a7a6183aae1e09d831df6748d566095a10');
const otherHash = InfoHashSchema.parse('dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c');
const releaseName = 'The.Matrix.1999.1080p.BluRay.x264-GRP';
const minute = 60_000;

let database: Database;
let client: FakeDownloadClient;
let events: ServerEvent[];
let searches: SearchTarget[];
let title: Title;
let release: Release;
let grab: Grab;
let clock: number;

const make = (deps: Partial<FailureDeps> = {}) =>
  new FailureHandler({
    store: database,
    client: () => client,
    events: { publish: (event) => events.push(event) },
    searchAgain: (target) => searches.push(target),
    now: () => new Date(clock),
    ...deps,
  });

const addTorrent = async (
  infoHash = hash,
  category: string | null = 'arrhub-films',
  tags = [grabTag(grab.id)],
) => {
  await client.add({
    source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${infoHash}` },
    mode: 'start',
    ...(category !== null && { category }),
    tags,
  });
};

const queued = () =>
  database.downloads.create({
    grabId: grab.id,
    titleId: title.id,
    releaseId: release.id,
    infoHash: hash,
    torrentName: releaseName,
    sizeBytes: 10,
    downloadedBytes: 2,
    progress: 0.2,
    status: 'stalled',
  });

beforeEach(() => {
  database = openMemoryDatabase();
  client = new FakeDownloadClient();
  events = [];
  searches = [];
  title = database.titles.create({
    mediaType: 'film',
    title: 'The Matrix',
    year: 1999,
    externalIds: { tmdb: '603' },
    alternativeTitles: [],
    monitored: true,
    waitForMatch: false,
  });
  release = database.releases.record({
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
    status: 'sent',
  });
  clock = Date.parse(grab.createdAt);
});

afterEach(() => {
  database.close();
});

const removed = () => client.calls.filter(({ method }) => method === 'remove');

describe('FailureHandler.check', () => {
  it('fails a torrent with no file list after the timeout', async () => {
    await addTorrent();
    const handler = make();
    await handler.check();
    clock += failureTimeouts.noMetadataMs - minute;
    await handler.check();
    expect(removed()).toEqual([]);

    clock += minute;
    await handler.check();
    expect(removed()).toEqual([{ method: 'remove', args: [hash, { deleteData: true }] }]);
    expect(database.grabs.get(grab.id)).toMatchObject({
      status: 'failed',
      error: 'No file list after 60 minutes',
    });
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({
        releaseId: release.id,
        releaseName,
        infoHash: hash,
        reason: 'no_seeds',
        note: 'No file list after 60 minutes',
      }),
    ]);
    expect(database.history.list({ limit: 10 }).map(({ type }) => type)).toEqual([
      'blocklisted',
      'download_failed',
    ]);
    expect(searches).toEqual([{ titleId: title.id }]);
  });

  it('fails a torrent with no new bytes for the timeout, and shows it in the queue', async () => {
    await addTorrent();
    client.setFiles(hash, [{ path: 'a.mkv', sizeBytes: 10 }]);
    client.update(hash, { status: 'stalled', downloadedBytes: 2 });
    const item = queued();
    const handler = make();
    await handler.check();
    clock += failureTimeouts.noProgressMs - minute;
    client.update(hash, { downloadedBytes: 3 });
    // New bytes start the clock again.
    await handler.check();
    clock += failureTimeouts.noProgressMs - minute;
    await handler.check();
    expect(removed()).toEqual([]);

    clock += minute;
    await handler.check();
    expect(removed()).toHaveLength(1);
    expect(database.downloads.get(item.id)).toMatchObject({
      status: 'error',
      error: 'No progress for 6 hours. Blocklisted, and searching again',
    });
    expect(events).toEqual([
      {
        type: 'queue_progress',
        items: [expect.objectContaining({ id: item.id, status: 'error', titleName: 'The Matrix' })],
        removed: [],
      },
    ]);
  });

  it('waits for a queued torrent, and counts the file list from when it left the queue', async () => {
    await addTorrent();
    client.update(hash, { status: 'queued' });
    const handler = make();
    await handler.check();
    clock += failureTimeouts.noMetadataMs * 3;
    await handler.check();
    expect(removed()).toEqual([]);

    client.update(hash, { status: 'downloading' });
    await handler.check();
    clock += failureTimeouts.noMetadataMs - minute;
    await handler.check();
    expect(removed()).toEqual([]);
    // Back in the queue, then out again: the clock starts over.
    client.update(hash, { status: 'queued' });
    await handler.check();
    client.update(hash, { status: 'downloading' });
    await handler.check();
    clock += failureTimeouts.noMetadataMs - minute;
    await handler.check();
    expect(removed()).toEqual([]);

    clock += minute;
    await handler.check();
    expect(removed()).toHaveLength(1);
    expect(database.grabs.get(grab.id)?.error).toBe('No file list after 60 minutes');
  });

  it('does not count time in the queue as no progress', async () => {
    await addTorrent();
    client.setFiles(hash, [{ path: 'a.mkv', sizeBytes: 10 }]);
    client.update(hash, { status: 'queued', downloadedBytes: 2 });
    const handler = make();
    await handler.check();
    clock += failureTimeouts.noProgressMs * 2;
    await handler.check();
    client.update(hash, { status: 'stalled' });
    await handler.check();
    clock += failureTimeouts.noProgressMs - minute;
    await handler.check();
    expect(removed()).toEqual([]);

    clock += minute;
    await handler.check();
    expect(database.grabs.get(grab.id)?.error).toBe('No progress for 6 hours');
  });

  it('after a restart, counts the file list from when it first sees the torrent', async () => {
    await addTorrent();
    clock += failureTimeouts.noMetadataMs * 5;
    const handler = make();
    await handler.check();
    clock += failureTimeouts.noMetadataMs - minute;
    await handler.check();
    expect(removed()).toEqual([]);
    clock += minute;
    await handler.check();
    expect(removed()).toHaveLength(1);
  });

  it('fails a torrent that stays in error, but not a paused one', async () => {
    await addTorrent();
    client.setFiles(hash, [{ path: 'a.mkv', sizeBytes: 10 }]);
    client.update(hash, { status: 'error', error: "the torrent's files are missing" });
    const handler = make();
    await handler.check();
    clock += failureTimeouts.errorMs;
    await handler.check();
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({
        reason: 'other',
        note: "qBittorrent reported an error for 15 minutes: the torrent's files are missing",
      }),
    ]);

    const paused = make();
    grab = database.grabs.create({ ...grab, status: 'sent' });
    await addTorrent(otherHash);
    client.update(otherHash, { status: 'paused' });
    clock += failureTimeouts.noMetadataMs * 10;
    await paused.check();
    expect(removed()).toHaveLength(1);
  });

  it('never touches a torrent outside its categories or without the grab tag', async () => {
    await addTorrent(hash, 'radarr');
    await addTorrent(otherHash, null);
    const third = InfoHashSchema.parse('5d3f4a2b1c0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a');
    await addTorrent(third, 'arrhub-films', [grabTag(grab.id).replace('grab', 'other')]);
    clock += failureTimeouts.noMetadataMs * 10;
    await make().check();
    expect(removed()).toEqual([]);
    expect(database.grabs.get(grab.id)?.status).toBe('sent');
  });

  it('records nothing when qBittorrent fails to remove the torrent', async () => {
    await addTorrent();
    client.fail('remove', new PluginError('unreachable', 'down'));
    clock += failureTimeouts.noMetadataMs;
    await make().check();
    expect(database.grabs.get(grab.id)?.status).toBe('sent');
    expect(database.blocklist.list()).toEqual([]);
    expect(searches).toEqual([]);
  });
});

describe('FailureHandler.failRelease', () => {
  it('removes the torrent, blocklists the release once and searches again', async () => {
    await addTorrent();
    const item = queued();
    const handler = make();
    await handler.failRelease(grab.id, 'The audio is German, not English');
    expect(removed()).toEqual([{ method: 'remove', args: [hash, { deleteData: true }] }]);
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({ reason: 'bad_language', note: 'The audio is German, not English' }),
    ]);
    expect(database.downloads.get(item.id)?.status).toBe('error');
    expect(database.history.list({ limit: 10 }).map(({ type }) => type)).toEqual(['blocklisted']);
    expect(searches).toEqual([{ titleId: title.id }]);

    await handler.failRelease(grab.id, 'Again', { blocklistReason: 'wrong_release' });
    expect(database.blocklist.list()).toHaveLength(1);
  });

  it('can keep the torrent and its data, and still blocklist and search again', async () => {
    await addTorrent();
    // qBittorrent is never asked, so it being down doesn't matter.
    client.fail('listByTag', new PluginError('unreachable', 'down'));
    await make().failRelease(grab.id, 'The audio is German', { keepTorrent: true });
    expect(removed()).toEqual([]);
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({ reason: 'bad_language', note: 'The audio is German' }),
    ]);
    expect(database.grabs.get(grab.id)?.status).toBe('failed');
    expect(searches).toEqual([{ titleId: title.id }]);
  });

  it('refuses a grab it does not know, and one it cannot remove', async () => {
    const handler = make();
    await expect(handler.failRelease(release.id as never, 'x')).rejects.toMatchObject({
      kind: 'not_found',
    });
    await addTorrent();
    client.fail('listByTag', new PluginError('unreachable', 'down'));
    await expect(handler.failRelease(grab.id, 'x')).rejects.toBeInstanceOf(FailureError);
    expect(database.blocklist.list()).toEqual([]);
  });
});

describe('targetOf', () => {
  const titleId = 'title-1' as Title['id'];
  const episodes = [
    { id: 'ep-1', seasonNumber: 1, episodeNumber: 1, absoluteNumber: 1 },
    { id: 'ep-2', seasonNumber: 1, episodeNumber: 2, absoluteNumber: 2 },
  ];
  const store = {
    episodes: { listByTitle: () => episodes },
  } as unknown as Parameters<typeof targetOf>[0];
  const release = (parsed: Partial<Release['parsed']>, seasonId?: string) =>
    ({
      parsed: { seasons: [], episodes: [], absoluteEpisodes: [], ...parsed },
      ...(seasonId && { seasonId }),
    }) as unknown as Release;

  it('narrows to the episode named by season and number', () => {
    expect(targetOf(store, { titleId }, release({ seasons: [1], episodes: [2] }))).toEqual({
      titleId,
      episodeId: 'ep-2',
    });
  });

  it('narrows to the episode named by its absolute number alone, as anime often is', () => {
    expect(targetOf(store, { titleId }, release({ absoluteEpisodes: [2] }, 'season-1'))).toEqual({
      titleId,
      episodeId: 'ep-2',
    });
  });

  it('falls back to the season, then the title', () => {
    expect(targetOf(store, { titleId }, release({ absoluteEpisodes: [1, 2] }, 'season-1'))).toEqual(
      { titleId, seasonId: 'season-1' },
    );
    expect(targetOf(store, { titleId }, undefined)).toEqual({ titleId });
  });
});
