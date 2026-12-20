import { QualityProfileIdSchema } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import { film, missingTitleId } from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

const input = {
  name: 'HD',
  allowedQualities: ['HDTV-1080p', 'WEBDL-1080p'],
  preferredQualities: ['WEBDL-1080p'],
  sizeLimits: [{ quality: 'WEBDL-1080p', minMbPerMinute: 12.5, maxMbPerMinute: 100 }],
  upgradeUntilQuality: 'WEBDL-1080p',
  allowUpgrades: true,
};

describe('QualityProfileRepository', () => {
  it('returns every field, with the qualities in order', () => {
    const profile = database.qualityProfiles.create(input);
    expect(profile).toMatchObject(input);
    expect(database.qualityProfiles.get(profile.id)).toEqual(profile);
  });

  it('lists by name', () => {
    const uhd = database.qualityProfiles.create({ ...input, name: 'UHD' });
    const any = database.qualityProfiles.create({ ...input, name: 'any' });
    expect(database.qualityProfiles.list()).toEqual([any, uhd]);
  });

  it('updates, and validates the result as a whole', () => {
    const { id } = database.qualityProfiles.create(input);
    const updated = database.qualityProfiles.update(id, { preferredQualities: null });
    expect(updated).not.toHaveProperty('preferredQualities');
    expect(() =>
      database.qualityProfiles.update(id, { allowedQualities: ['HDTV-1080p'] }),
    ).toThrow();
    expect(database.qualityProfiles.get(id)).toEqual(updated);
    const missing = QualityProfileIdSchema.parse(missingTitleId);
    expect(database.qualityProfiles.update(missing, { name: 'None' })).toBeUndefined();
  });

  it('can be deleted only once no title uses it', () => {
    const { id } = database.qualityProfiles.create(input);
    const title = database.titles.create({ ...film, qualityProfileId: id });
    expect(() => database.qualityProfiles.delete(id)).toThrow();
    database.titles.update(title.id, { qualityProfileId: null });
    expect(database.qualityProfiles.delete(id)).toBe(true);
    expect(database.qualityProfiles.list()).toEqual([]);
  });
});
