import { describe, expect, it } from 'vitest';
import {
  MusicAlbumSchema,
  MusicArtistSchema,
  MusicTrackSchema,
  ParsedMusicSchema,
} from './music.js';
import { ParsedReleaseSchema } from './releases.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
// A MusicBrainz id from before it used version 4 UUIDs.
const oldMbid = 'b1392450-e666-3926-a536-22c65f834433';
const now = '2026-12-21T10:00:00.000Z';

describe('MusicArtistSchema', () => {
  const artist = {
    id: uuid,
    musicbrainzId: oldMbid,
    name: 'Radiohead',
    monitored: true,
    albumTypes: ['album', 'ep'],
    includeSecondary: false,
    createdAt: now,
    updatedAt: now,
  };

  it('takes an artist with the albums to add for them', () => {
    expect(MusicArtistSchema.parse(artist)).toEqual(artist);
  });

  it('needs at least one album type', () => {
    expect(MusicArtistSchema.safeParse({ ...artist, albumTypes: [] }).success).toBe(false);
  });

  it('refuses a MusicBrainz id that is not a UUID', () => {
    expect(MusicArtistSchema.safeParse({ ...artist, musicbrainzId: '1535' }).success).toBe(false);
  });
});

describe('MusicAlbumSchema and MusicTrackSchema', () => {
  it('keep the credit, the edition and each track’s disc and length', () => {
    const album = {
      titleId: uuid,
      artistCredit: 'Lemaitre & RebMoe',
      artistMusicbrainzIds: [oldMbid],
      primaryType: 'Album',
      secondaryTypes: [],
      editionId: oldMbid,
    };
    expect(MusicAlbumSchema.parse(album)).toEqual(album);
    const track = {
      episodeId: uuid,
      titleId: uuid,
      discNumber: 2,
      trackNumber: 1,
      number: 'B1',
      lengthSeconds: 284,
    };
    expect(MusicTrackSchema.parse(track)).toEqual(track);
    expect(MusicTrackSchema.safeParse({ ...track, discNumber: 0 }).success).toBe(false);
  });
});

describe('ParsedMusicSchema', () => {
  const parsed = {
    rawTitle: 'Artist - Album (2020) [FLAC 24-96]',
    title: 'Album',
    alternativeTitles: [],
    year: 2020,
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    quality: 'FLAC 24bit',
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: [],
    proper: false,
    repack: false,
  };

  it('is part of a parsed release, for music only', () => {
    const music = {
      artist: 'Artist',
      discography: false,
      format: 'flac',
      lossless: true,
      bitDepth: 24,
      sampleRateKhz: 96,
    };
    expect(ParsedReleaseSchema.parse({ ...parsed, music })).toEqual({ ...parsed, music });
    expect(ParsedReleaseSchema.parse(parsed)).toEqual(parsed);
  });

  it('takes LAME presets and the years of a discography', () => {
    const music = { discography: true, fromYear: 1993, toYear: 2016, format: 'mp3', vbr: 'V0' };
    expect(ParsedMusicSchema.parse(music)).toEqual(music);
    expect(ParsedMusicSchema.safeParse({ ...music, vbr: 'V9' }).success).toBe(false);
    expect(ParsedMusicSchema.safeParse({ ...music, format: 'mp4' }).success).toBe(false);
  });
});
