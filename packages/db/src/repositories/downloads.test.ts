import { BlocklistEntryIdSchema, GrabIdSchema, InfoHashSchema } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { contextOf, openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import {
  addGrabbedFilm,
  indexerId,
  infoHash,
  missingTitleId,
  otherIndexerId,
  otherInfoHash,
  sighting,
  verdict,
} from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

describe('GrabRepository', () => {
  it('stores a grab and follows its status', () => {
    const { title, grab } = addGrabbedFilm(database);
    expect(database.grabs.get(grab.id)).toEqual(grab);
    const failed = database.grabs.update(grab.id, { status: 'failed', error: 'Refused', verdict });
    expect(failed).toMatchObject({ status: 'failed', error: 'Refused', verdict });
    const retried = database.grabs.update(grab.id, { status: 'sent', error: null });
    expect(retried).not.toHaveProperty('error');
    expect(database.grabs.list({ titleId: title.id })).toEqual([retried]);
    expect(database.grabs.list({ status: 'sent' })).toEqual([retried]);
    expect(database.grabs.list({ status: 'failed' })).toEqual([]);
    const missing = GrabIdSchema.parse(missingTitleId);
    expect(database.grabs.update(missing, { status: 'sent' })).toBeUndefined();
  });

  it('keeps the release it grabbed from being deleted', () => {
    const { release } = addGrabbedFilm(database);
    expect(() =>
      contextOf(database).db.$client.prepare('delete from releases where id = ?').run(release.id),
    ).toThrow('FOREIGN KEY');
  });
});

describe('DownloadItemRepository', () => {
  it('finds downloads by status, grab and info hash', () => {
    const { grab, download } = addGrabbedFilm(database);
    expect(database.downloads.get(download.id)).toEqual(download);
    expect(database.downloads.list()).toEqual([download]);
    expect(database.downloads.list({ statuses: ['downloading', 'stalled'] })).toEqual([download]);
    expect(database.downloads.list({ statuses: ['imported'] })).toEqual([]);
    expect(database.downloads.list({ statuses: [] })).toEqual([]);
    expect(database.downloads.list({ grabId: grab.id })).toEqual([download]);
    const upperCase = InfoHashSchema.parse(infoHash.toUpperCase());
    expect(database.downloads.list({ infoHash: upperCase })).toEqual([download]);
    expect(database.downloads.list({ infoHash: otherInfoHash })).toEqual([]);
  });

  it('follows progress, with sizes over 4 GB', () => {
    const { download } = addGrabbedFilm(database);
    const updated = database.downloads.update(download.id, {
      downloadedBytes: 6_000_000_000,
      progress: 0.486,
      status: 'paused',
      seeders: 0,
    });
    expect(updated).toMatchObject({ downloadedBytes: 6_000_000_000, progress: 0.486, seeders: 0 });
    expect(database.downloads.get(download.id)).toEqual(updated);
    expect(database.downloads.delete(download.id)).toBe(true);
    expect(database.downloads.list()).toEqual([]);
  });
});

describe('BlocklistRepository', () => {
  const { releaseName } = sighting;
  const block = () => {
    const release = database.releases.record(sighting);
    return database.blocklist.add({
      releaseId: release.id,
      releaseName,
      reason: 'bad_language',
      note: 'Russian only',
    });
  };

  it('blocks the info hash everywhere and the name at that indexer', () => {
    const entry = block();
    expect(entry).toMatchObject({ infoHash, indexerId });
    const find = database.blocklist.find.bind(database.blocklist);
    expect(find({ infoHash, releaseName: 'Renamed', indexerId: otherIndexerId })).toEqual(entry);
    expect(find({ releaseName, indexerId })).toEqual(entry);
    expect(find({ infoHash: otherInfoHash, releaseName, indexerId })).toEqual(entry);
    expect(find({ infoHash: otherInfoHash, releaseName, indexerId: otherIndexerId })).toBe(
      undefined,
    );
    expect(find({ releaseName: 'Other', indexerId })).toBeUndefined();
  });

  it('still blocks the name at the first indexer once another one offers the release', () => {
    const entry = block();
    database.releases.record({ ...sighting, indexerId: otherIndexerId });
    expect(database.blocklist.find({ releaseName, indexerId })).toEqual(entry);
  });

  it('blocks a name at every indexer when no release is given', () => {
    const entry = database.blocklist.add({ releaseName, reason: 'manual' });
    expect(database.blocklist.find({ releaseName, indexerId })).toEqual(entry);
    expect(database.blocklist.find({ releaseName, indexerId: otherIndexerId })).toEqual(entry);
  });

  it('lists the newest first and removes entries', () => {
    const first = block();
    const second = database.blocklist.add({ releaseName: 'Other', reason: 'manual' });
    expect(database.blocklist.list()).toEqual([second, first]);
    expect(database.blocklist.delete(first.id)).toBe(true);
    expect(database.blocklist.list()).toEqual([second]);
    expect(database.blocklist.delete(BlocklistEntryIdSchema.parse(missingTitleId))).toBe(false);
  });
});
