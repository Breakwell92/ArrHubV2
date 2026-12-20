import { openMemoryDatabase } from '@arrhub/db';
import { expect, it } from 'vitest';
import { addDefaultProfiles } from './defaults.js';

it("adds Radarr's and Sonarr's profiles to an empty server, once", () => {
  const database = openMemoryDatabase();
  addDefaultProfiles(database);
  addDefaultProfiles(database);
  const names = database.qualityProfiles.list().map(({ name }) => name);
  expect(names).toHaveLength(18);
  expect(names).toContain('Films HD-1080p');
  expect(names).toContain('Series Ultra-HD');
  expect(names).toContain('Anime HD - 720p/1080p');
});

it('leaves profiles that are already there alone', () => {
  const database = openMemoryDatabase();
  database.qualityProfiles.create({
    name: 'Mine',
    allowedQualities: ['SDTV'],
    sizeLimits: [],
    allowUpgrades: false,
  });
  addDefaultProfiles(database);
  expect(database.qualityProfiles.list().map(({ name }) => name)).toEqual(['Mine']);
});
