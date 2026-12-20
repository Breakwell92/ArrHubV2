import { InfoHashSchema, ReleaseIdSchema } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { contextOf, openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import {
  film,
  infoHash,
  missingTitleId,
  otherIndexerId,
  otherInfoHash,
  series,
  sighting,
  verdict,
  without,
} from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

const stored = () =>
  contextOf(database).db.$client.prepare('select count(*) from releases').pluck().get();
const withoutHash = without(sighting, 'infoHash');
const withoutHashOrGuid = without(withoutHash, 'guid');

describe('ReleaseRepository', () => {
  it('returns every field it was given', () => {
    const input = {
      ...sighting,
      titleId: database.titles.create(film).id,
      detailsUrl: 'https://indexer.example/details/1',
      leechers: 0,
      publishDate: '2026-01-02T03:04:05.000Z',
    };
    const release = database.releases.record(input);
    expect(release).toMatchObject(input);
    expect(database.releases.get(release.id)).toEqual(release);
  });

  it('stores a torrent once, whichever indexer offers it and however its hash is written', () => {
    const first = database.releases.record(sighting);
    const second = database.releases.record({
      ...sighting,
      indexerId: otherIndexerId,
      guid: 'other',
      infoHash: InfoHashSchema.parse(infoHash.toUpperCase()),
      seeders: 99,
    });
    expect(second).toEqual({ ...first, indexerId: otherIndexerId, guid: 'other', seeders: 99 });
    expect(stored()).toBe(1);
    expect(database.releases.findByInfoHash(InfoHashSchema.parse(infoHash.toUpperCase()))).toEqual(
      second,
    );
  });

  it('recognises a release without a hash by its guid, or else by its download link', () => {
    const byGuid = database.releases.record(withoutHash);
    const moved = { ...withoutHash, downloadUrl: 'https://indexer.example/download/new' };
    expect(database.releases.record(moved).id).toBe(byGuid.id);
    const byUrl = database.releases.record(withoutHashOrGuid);
    expect(byUrl.id).not.toBe(byGuid.id);
    expect(database.releases.record(withoutHashOrGuid).id).toBe(byUrl.id);
    expect(database.releases.record({ ...withoutHash, indexerId: otherIndexerId }).id).not.toBe(
      byGuid.id,
    );
    expect(stored()).toBe(3);
  });

  it('learns a hash later, and keeps it when a sighting lacks it', () => {
    const first = database.releases.record(withoutHash);
    const second = database.releases.record(sighting);
    expect(second).toEqual({ ...first, infoHash });
    expect(database.releases.record(withoutHash)).toEqual(second);
    expect(stored()).toBe(1);
  });

  it('treats another hash under the same guid as another torrent', () => {
    const first = database.releases.record(sighting);
    const second = database.releases.record({ ...sighting, infoHash: otherInfoHash });
    expect(second.id).not.toBe(first.id);
    expect(database.releases.get(first.id)).toEqual(first);
  });

  it('keeps the title it was matched to until it is matched to another', () => {
    const show = database.titles.create(series);
    const [season] = database.seasons.upsert(show.id, [
      { seasonNumber: 1, monitored: true, episodeCount: 7 },
    ]);
    if (!season) throw new Error('not added');
    database.releases.record({ ...sighting, titleId: show.id, seasonId: season.id });
    expect(database.releases.record(sighting)).toMatchObject({
      titleId: show.id,
      seasonId: season.id,
    });
    const other = database.titles.create(film);
    const moved = database.releases.record({ ...sighting, titleId: other.id });
    expect(moved.titleId).toBe(other.id);
    expect(moved).not.toHaveProperty('seasonId');
  });

  it('caches a verdict that survives seeing the release again', () => {
    const release = database.releases.record(sighting);
    expect(database.releases.getVerdict(release.id)).toBeUndefined();
    expect(database.releases.saveVerdict(release.id, verdict)).toBe(true);
    database.releases.record({ ...sighting, seeders: 1 });
    expect(database.releases.getVerdict(release.id)).toEqual(verdict);
    expect(database.releases.get(release.id)).not.toHaveProperty('verdict');
    const missing = ReleaseIdSchema.parse(missingTitleId);
    expect(database.releases.saveVerdict(missing, verdict)).toBe(false);
  });
});
