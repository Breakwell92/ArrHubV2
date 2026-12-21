import { openMemoryDatabase } from '@arrhub/db';
import { expect, it } from 'vitest';
import { generalSettingsKey, readSettings } from '../settings/general.js';
import { addDefaultProfiles } from './defaults.js';

it("adds Radarr's and Sonarr's profiles, and music's, to an empty server, once", () => {
  const database = openMemoryDatabase();
  addDefaultProfiles(database);
  addDefaultProfiles(database);
  const names = database.qualityProfiles.list().map(({ name }) => name);
  expect(names).toHaveLength(21);
  expect(names).toContain('Films HD-1080p');
  expect(names).toContain('Series Ultra-HD');
  expect(names).toContain('Anime HD - 720p/1080p');
  expect(names).toContain('Music Lossless');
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

it('gives each built-in profile its media type', () => {
  const database = openMemoryDatabase();
  addDefaultProfiles(database);
  const typeOf = (name: string) =>
    database.qualityProfiles.list().find((profile) => profile.name === name)?.mediaType;
  expect(typeOf('Films HD-1080p')).toBe('film');
  expect(typeOf('Series SD')).toBe('series');
  expect(typeOf('Anime Ultra-HD')).toBe('anime');
  expect(typeOf('Music Any')).toBe('music');
});

it('makes HD-1080p, or Any for music, the default for each type without one, and keeps a saved one', () => {
  const database = openMemoryDatabase();
  addDefaultProfiles(database);
  const idOf = (name: string) =>
    database.qualityProfiles.list().find((profile) => profile.name === name)?.id;
  expect(readSettings(database).defaultQualityProfiles).toEqual({
    film: idOf('Films HD-1080p'),
    series: idOf('Series HD-1080p'),
    anime: idOf('Anime HD-1080p'),
    music: idOf('Music Any'),
  });

  const uhd = idOf('Films Ultra-HD');
  database.settings.set(generalSettingsKey, {
    ...readSettings(database),
    defaultQualityProfiles: { film: uhd },
  });
  addDefaultProfiles(database);
  expect(readSettings(database).defaultQualityProfiles).toEqual({
    film: uhd,
    series: idOf('Series HD-1080p'),
    anime: idOf('Anime HD-1080p'),
    music: idOf('Music Any'),
  });
});

it('picks no default when the built-in HD-1080p profile is gone', () => {
  const database = openMemoryDatabase();
  database.qualityProfiles.create({
    name: 'Mine',
    allowedQualities: ['SDTV'],
    sizeLimits: [],
    allowUpgrades: false,
  });
  addDefaultProfiles(database);
  expect(readSettings(database).defaultQualityProfiles).toEqual({});
});
