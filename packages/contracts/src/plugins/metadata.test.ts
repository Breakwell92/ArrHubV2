import { describe, expect, it } from 'vitest';
import {
  canDescribeGames,
  canDescribeMusic,
  canReadCache,
  MetadataAlbumEditionDetailsSchema,
  MetadataAlbumSchema,
  MetadataTrackSchema,
  MetadataGameReleaseSchema,
  MetadataGameSchema,
  MetadataTitleSchema,
} from './metadata.js';

const windows = { providerId: '6', platform: 'windows', name: 'PC (Microsoft Windows)' } as const;

describe('MetadataGameReleaseSchema', () => {
  it('takes a release date at each precision', () => {
    const releases = [
      {
        platform: windows,
        region: 'europe',
        precision: 'day',
        date: '2015-05-19',
        year: 2015,
        month: 5,
      },
      { region: 'japan', precision: 'month', year: 2019, month: 10, human: 'Oct 2019' },
      { region: 'korea', precision: 'quarter', year: 2026, quarter: 3, human: 'Q3 2026' },
      { region: 'worldwide', precision: 'year', year: 2027 },
      { region: 'other', precision: 'unknown', human: 'TBD' },
    ];
    for (const release of releases) {
      expect(MetadataGameReleaseSchema.parse(release)).toEqual(release);
    }
  });

  it('refuses parts more exact than its precision', () => {
    const refused = [
      { region: 'europe', precision: 'month', year: 2015, month: 5, date: '2015-05-19' },
      { region: 'europe', precision: 'year', year: 2015, month: 5 },
      { region: 'europe', precision: 'year', year: 2015, quarter: 2 },
      { region: 'europe', precision: 'unknown', year: 2015 },
    ];
    for (const release of refused) {
      expect(MetadataGameReleaseSchema.safeParse(release).success).toBe(false);
    }
  });

  it('refuses a region or platform it does not know', () => {
    expect(
      MetadataGameReleaseSchema.safeParse({ region: 'mars', precision: 'unknown' }).success,
    ).toBe(false);
    expect(
      MetadataGameReleaseSchema.safeParse({
        platform: { ...windows, platform: 'amiga' },
        region: 'europe',
        precision: 'unknown',
      }).success,
    ).toBe(false);
  });
});

describe('MetadataGameSchema', () => {
  const title = (mediaType: 'game' | 'film') =>
    MetadataTitleSchema.parse({
      mediaType,
      title: 'The Witcher 3: Wild Hunt',
      alternativeTitles: [],
      externalIds: { igdb: '1942' },
    });

  it('is a game title with its platforms and release dates', () => {
    const game = { title: title('game'), platforms: [windows], releaseDates: [] };
    expect(MetadataGameSchema.parse(game)).toEqual(game);
  });

  it('refuses a title of another media type', () => {
    const film = { title: title('film'), platforms: [], releaseDates: [] };
    expect(MetadataGameSchema.safeParse(film).success).toBe(false);
  });
});

describe('canReadCache', () => {
  it('is true only with cached and getMany', () => {
    const cached = () => undefined;
    const getMany = () => Promise.resolve([]);
    expect(canReadCache({ cached, getMany })).toBe(true);
    expect(canReadCache({ cached })).toBe(false);
    expect(canReadCache({ getMany })).toBe(false);
    expect(canReadCache(null)).toBe(false);
  });
});

describe('canDescribeGames', () => {
  it('is true only with a game method', () => {
    expect(canDescribeGames({ game: () => Promise.resolve(undefined) })).toBe(true);
    expect(canDescribeGames({ get: () => Promise.resolve(undefined) })).toBe(false);
    expect(canDescribeGames(undefined)).toBe(false);
  });
});

describe('MetadataAlbumSchema', () => {
  const title = (mediaType: 'music' | 'film') =>
    MetadataTitleSchema.parse({
      mediaType,
      title: 'OK Computer',
      alternativeTitles: [],
      externalIds: { musicbrainz: 'b1392450-e666-3926-a536-22c65f834433' },
    });

  it('is a music title with its artist credit', () => {
    const album = {
      title: title('music'),
      artist: 'Radiohead',
      artistIds: ['a74b1b7f-71a5-4011-9441-d0b5e4122711'],
      primaryType: 'Album',
      secondaryTypes: [],
    };
    expect(MetadataAlbumSchema.parse(album)).toEqual(album);
  });

  it('refuses a title of another media type', () => {
    const film = { title: title('film'), artistIds: [], secondaryTypes: [] };
    expect(MetadataAlbumSchema.safeParse(film).success).toBe(false);
  });
});

describe('MetadataAlbumEditionDetailsSchema', () => {
  it('has tracks with their length, number as printed and recording', () => {
    const edition = {
      id: '1834eae1-741b-3c03-9ca5-0df3decb43ea',
      title: 'OK Computer',
      status: 'Official',
      date: '1997-05',
      formats: ['12" Vinyl', '12" Vinyl'],
      discCount: 2,
      trackCount: 2,
      artistIds: [],
      tracks: [
        { discNumber: 1, trackNumber: 1, title: 'Airbag', number: 'A1', lengthSeconds: 284 },
        { discNumber: 2, trackNumber: 1, title: 'Karma Police', artist: 'Radiohead' },
      ],
    };
    expect(MetadataAlbumEditionDetailsSchema.parse(edition)).toEqual(edition);
    expect(MetadataAlbumEditionDetailsSchema.safeParse({ ...edition, date: '97' }).success).toBe(
      false,
    );
  });

  it('leaves the length optional on a plain track', () => {
    const track = { discNumber: 1, trackNumber: 2, title: 'Paranoid Android' };
    expect(MetadataTrackSchema.parse(track)).toEqual(track);
    expect(MetadataTrackSchema.safeParse({ ...track, lengthSeconds: -1 }).success).toBe(false);
  });
});

describe('canDescribeMusic', () => {
  it('is true only with the music methods', () => {
    const none = () => Promise.resolve(undefined);
    expect(canDescribeMusic({ artistAlbums: none, release: none })).toBe(true);
    expect(canDescribeMusic({ artistAlbums: none })).toBe(false);
    expect(canDescribeMusic({ game: none })).toBe(false);
    expect(canDescribeMusic(null)).toBe(false);
  });
});
