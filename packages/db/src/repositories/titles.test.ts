import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import {
  addGrabbedFilm,
  english,
  film,
  missingTitleId,
  series,
  without,
} from '../testing/fixtures.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

describe('TitleRepository', () => {
  it('returns every field it was given', () => {
    const profile = database.qualityProfiles.create({
      name: 'HD',
      allowedQualities: ['WEBDL-1080p'],
      sizeLimits: [],
      allowUpgrades: false,
    });
    const input = {
      ...film,
      sortTitle: 'Matrix',
      originalTitle: 'The Matrix',
      year: 1999,
      releaseDate: '1999-03-31',
      runtimeMinutes: 136,
      originalLanguage: english,
      alternativeTitles: ['Matrix'],
      overview: 'A hacker learns the truth.',
      posterUrl: 'https://images.example/poster.jpg',
      backdropUrl: 'https://images.example/backdrop.jpg',
      waitForMatch: true,
      rootFolder: '/films',
      folder: '/films/The Matrix',
      qualityProfileId: profile.id,
      languagePreference: 'any' as const,
    };
    const title = database.titles.create(input);
    expect(title).toMatchObject(input);
    expect(database.titles.get(title.id)).toEqual(title);
    expect(database.titles.get(missingTitleId)).toBeUndefined();
  });

  it('refuses a title the domain type refuses', () => {
    expect(() => database.titles.create({ ...film, title: '' })).toThrow();
    expect(() => database.titles.create({ ...film, externalIds: {} })).toThrow();
    expect(database.titles.list()).toEqual([]);
  });

  it('lists by name, ignoring case, and filters by type and monitored', () => {
    const matrix = database.titles.create({ ...film, sortTitle: 'matrix' });
    const alien = database.titles.create({
      ...film,
      title: 'Alien',
      externalIds: { tmdb: '348' },
      monitored: false,
    });
    const show = database.titles.create(series);
    expect(database.titles.list()).toEqual([alien, show, matrix]);
    expect(database.titles.list({ mediaType: 'film' })).toEqual([alien, matrix]);
    expect(database.titles.list({ monitored: true })).toEqual([show, matrix]);
    expect(database.titles.list({ mediaType: 'film', monitored: false })).toEqual([alien]);
  });

  it('finds a title by external id within its media type', () => {
    const matrix = database.titles.create(film);
    const show = database.titles.create({ ...series, externalIds: { tmdb: '603' } });
    expect(database.titles.listByExternalId('film', 'tmdb', '603')).toEqual([matrix]);
    expect(database.titles.listByExternalId('series', 'tmdb', '603')).toEqual([show]);
    expect(database.titles.listByExternalId('film', 'imdb', '603')).toEqual([]);
  });

  it('refuses the same external id twice, and leaves nothing behind', () => {
    const matrix = database.titles.create(film);
    expect(() => database.titles.create({ ...film, title: 'Copy' })).toThrow();
    expect(database.titles.list()).toEqual([matrix]);
  });

  it('lets anime share every id except the AniList one', () => {
    const anime = { ...film, mediaType: 'anime' as const };
    const first = database.titles.create({ ...anime, externalIds: { anilist: '1', tvdb: '9' } });
    const second = database.titles.create({ ...anime, externalIds: { anilist: '2', tvdb: '9' } });
    const found = database.titles.listByExternalId('anime', 'tvdb', '9');
    expect(new Set(found.map((title) => title.id))).toEqual(new Set([first.id, second.id]));
    expect(() => database.titles.create({ ...anime, externalIds: { anilist: '2' } })).toThrow();
  });

  it('updates the fields given, clears those set to null and keeps the rest', () => {
    const title = database.titles.create({ ...film, year: 1999, overview: 'Text' });
    const updated = database.titles.update(title.id, {
      title: 'Matrix',
      overview: null,
      externalIds: { tmdb: '604' },
    });
    expect(updated).toEqual({
      ...without(title, 'overview'),
      title: 'Matrix',
      externalIds: { tmdb: '604' },
      updatedAt: updated?.updatedAt,
    });
    expect(database.titles.get(title.id)).toEqual(updated);
    expect(database.titles.listByExternalId('film', 'tmdb', '603')).toEqual([]);
    expect(database.titles.update(missingTitleId, { title: 'None' })).toBeUndefined();
  });

  it("keeps a title's own folder until it is cleared, and works without one", () => {
    const title = database.titles.create(series);
    expect(title.folder).toBeUndefined();
    const kept = database.titles.update(title.id, { folder: '/media/TV Shows/Doctor Who' });
    expect(database.titles.get(title.id)?.folder).toBe('/media/TV Shows/Doctor Who');
    expect(kept?.folder).toBe('/media/TV Shows/Doctor Who');
    database.titles.update(title.id, { folder: null });
    expect(database.titles.get(title.id)).not.toHaveProperty('folder');
  });

  it('moves its external ids along when the media type changes', () => {
    const title = database.titles.create(series);
    database.titles.update(title.id, { mediaType: 'anime' });
    expect(database.titles.listByExternalId('anime', 'tvdb', '81189')).toHaveLength(1);
    expect(database.titles.listByExternalId('series', 'tvdb', '81189')).toEqual([]);
  });

  it('takes everything about it along when deleted, except releases and the blocklist', () => {
    const added = addGrabbedFilm(database);
    const blocked = database.blocklist.add({
      releaseId: added.release.id,
      releaseName: added.release.releaseName,
      titleId: added.title.id,
      reason: 'bad_language',
    });
    expect(database.titles.delete(added.title.id)).toBe(true);
    expect(database.titles.delete(added.title.id)).toBe(false);

    expect(database.shortlists.get(added.shortlist.id)).toBeUndefined();
    expect(database.picks.get(added.pick.id)).toBeUndefined();
    expect(database.grabs.get(added.grab.id)).toBeUndefined();
    expect(database.downloads.get(added.download.id)).toBeUndefined();
    expect(database.files.get(added.file.id)).toBeUndefined();
    expect(database.attention.get(added.attention.id)).toBeUndefined();
    expect(database.history.list({ limit: 10 })).toEqual([]);

    expect(database.releases.get(added.release.id)).toEqual(without(added.release, 'titleId'));
    expect(database.blocklist.list()).toEqual([without(blocked, 'titleId')]);
  });
});
