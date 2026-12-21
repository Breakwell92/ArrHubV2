import { MusicArtistIdSchema } from '@arrhub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import type { NewTitle } from '../index.js';
import { missingTitleId } from '../testing/fixtures.js';
import type { NewMusicArtist } from './music.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

const radiohead: NewMusicArtist = {
  musicbrainzId: 'a74b1b7f-71a5-4011-9441-d0b5e4122711',
  name: 'Radiohead',
  sortName: 'Radiohead',
  country: 'GB',
  monitored: true,
  albumTypes: ['album', 'ep'],
  includeSecondary: false,
};

const album: NewTitle = {
  mediaType: 'music',
  title: 'OK Computer',
  year: 1997,
  externalIds: { musicbrainz: 'b1392450-e666-3926-a536-22c65f834433' },
  alternativeTitles: [],
  monitored: true,
  waitForMatch: false,
  languagePreference: 'any',
};

const profile = {
  name: 'Music Any',
  mediaType: 'music' as const,
  allowedQualities: ['MP3-320', 'FLAC'],
  sizeLimits: [],
  allowUpgrades: false,
};

describe('MusicArtistRepository', () => {
  it('stores an artist and finds them by MusicBrainz id', () => {
    const artist = database.musicArtists.create(radiohead);
    expect(artist).toMatchObject(radiohead);
    expect(database.musicArtists.get(artist.id)).toEqual(artist);
    expect(database.musicArtists.findByMusicBrainzId(radiohead.musicbrainzId)).toEqual(artist);
    expect(() => database.musicArtists.create({ ...radiohead, name: 'Again' })).toThrow();
  });

  it('lists by sort name, and only the monitored when asked', () => {
    const beatles = database.musicArtists.create({
      ...radiohead,
      musicbrainzId: 'b10bbbfc-cf9e-42e0-be17-e2c3e1d2600d',
      name: 'The Beatles',
      sortName: 'Beatles, The',
      monitored: false,
    });
    const artist = database.musicArtists.create(radiohead);
    expect(database.musicArtists.list()).toEqual([beatles, artist]);
    expect(database.musicArtists.list({ monitored: true })).toEqual([artist]);
  });

  it('updates, clears with null, and validates the result', () => {
    const { qualityProfileId } = { qualityProfileId: database.qualityProfiles.create(profile).id };
    const artist = database.musicArtists.create({ ...radiohead, qualityProfileId });
    const updated = database.musicArtists.update(artist.id, {
      monitored: false,
      qualityProfileId: null,
    });
    expect(updated).toMatchObject({ monitored: false });
    expect(updated).not.toHaveProperty('qualityProfileId');
    expect(() => database.musicArtists.update(artist.id, { albumTypes: [] })).toThrow();
    const missing = MusicArtistIdSchema.parse(missingTitleId);
    expect(database.musicArtists.update(missing, { monitored: true })).toBeUndefined();
  });

  it('keeps a quality profile an artist uses', () => {
    const { id } = database.qualityProfiles.create(profile);
    database.musicArtists.create({ ...radiohead, qualityProfileId: id });
    expect(() => database.qualityProfiles.delete(id)).toThrow();
  });
});

describe('MusicAlbumRepository and MusicTrackRepository', () => {
  const setUp = () => {
    const artist = database.musicArtists.create(radiohead);
    const title = database.titles.create(album);
    database.seasons.upsert(title.id, [{ seasonNumber: 1, monitored: true, episodeCount: 2 }]);
    const episodes = database.episodes.upsert(title.id, [
      { seasonNumber: 1, episodeNumber: 2, title: 'Paranoid Android', monitored: true },
      { seasonNumber: 1, episodeNumber: 1, title: 'Airbag', monitored: true },
    ]);
    return { artist, title, episodes };
  };

  it('keeps an album’s credit and edition, and replaces them', () => {
    const { artist, title } = setUp();
    const saved = database.musicAlbums.set({
      titleId: title.id,
      artistId: artist.id,
      artistCredit: 'Radiohead',
      artistMusicbrainzIds: [radiohead.musicbrainzId],
      primaryType: 'Album',
      secondaryTypes: [],
    });
    expect(database.musicAlbums.get(title.id)).toEqual(saved);
    const edition = '1834eae1-741b-3c03-9ca5-0df3decb43ea';
    database.musicAlbums.set({ ...saved, editionId: edition });
    expect(database.musicAlbums.get(title.id)?.editionId).toBe(edition);
    expect(database.musicAlbums.listByArtist(artist.id)).toHaveLength(1);
  });

  it('keeps the album without its artist once the artist goes, and goes with its title', () => {
    const { artist, title } = setUp();
    database.musicAlbums.set({
      titleId: title.id,
      artistId: artist.id,
      artistMusicbrainzIds: [],
      secondaryTypes: [],
    });
    database.musicArtists.delete(artist.id);
    expect(database.musicAlbums.get(title.id)).not.toHaveProperty('artistId');
    database.titles.delete(title.id);
    expect(database.musicAlbums.get(title.id)).toBeUndefined();
  });

  it('lists tracks in episode order, and drops them with their episode', () => {
    const { title, episodes } = setUp();
    const [second, first] = episodes;
    if (!first || !second) throw new Error('no episodes');
    database.musicTracks.set([
      {
        episodeId: second.id,
        titleId: title.id,
        discNumber: 1,
        trackNumber: 2,
        lengthSeconds: 383,
      },
      { episodeId: first.id, titleId: title.id, discNumber: 1, trackNumber: 1, number: 'A1' },
    ]);
    const tracks = database.musicTracks.listByTitle(title.id);
    expect(tracks.map(({ episodeId }) => episodeId)).toEqual([first.id, second.id]);
    expect(tracks[0]).toMatchObject({ number: 'A1' });
    database.episodes.delete(first.id);
    expect(database.musicTracks.listByTitle(title.id)).toHaveLength(1);
    database.musicTracks.delete([second.id]);
    expect(database.musicTracks.listByTitle(title.id)).toEqual([]);
  });
});
