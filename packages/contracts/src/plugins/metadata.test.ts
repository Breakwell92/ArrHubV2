import { describe, expect, it } from 'vitest';
import {
  canDescribeGames,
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

describe('canDescribeGames', () => {
  it('is true only with a game method', () => {
    expect(canDescribeGames({ game: () => Promise.resolve(undefined) })).toBe(true);
    expect(canDescribeGames({ get: () => Promise.resolve(undefined) })).toBe(false);
    expect(canDescribeGames(undefined)).toBe(false);
  });
});
