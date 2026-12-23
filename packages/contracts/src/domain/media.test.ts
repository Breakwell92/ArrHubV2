import { describe, expect, it } from 'vitest';
import {
  EpisodeSchema,
  ExternalIdsSchema,
  GamePlatformSchema,
  keepsTitleFolder,
  librarySectionOf,
  MediaTypeSchema,
  SeasonSchema,
  TitleSchema,
} from './media.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';

const title = {
  id: uuid,
  mediaType: 'film',
  title: 'Arrival',
  year: 2016,
  externalIds: { tmdb: '329865' },
  alternativeTitles: [],
  monitored: true,
  waitForMatch: false,
  createdAt: now,
  updatedAt: now,
};

describe('MediaTypeSchema', () => {
  it('accepts film, series, anime, music and game', () => {
    for (const value of ['film', 'series', 'anime', 'music', 'game'] as const) {
      expect(MediaTypeSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects other values', () => {
    expect(MediaTypeSchema.safeParse('book').success).toBe(false);
    expect(MediaTypeSchema.safeParse('').success).toBe(false);
  });
});

describe('ExternalIdsSchema', () => {
  it('accepts one or more external ids', () => {
    expect(ExternalIdsSchema.safeParse({ tmdb: '1' }).success).toBe(true);
    expect(ExternalIdsSchema.safeParse({ anilist: '1', igdb: '2' }).success).toBe(true);
  });
  it('rejects empty objects, empty values and unknown keys', () => {
    expect(ExternalIdsSchema.safeParse({}).success).toBe(false);
    expect(ExternalIdsSchema.safeParse({ tmdb: '' }).success).toBe(false);
    expect(ExternalIdsSchema.safeParse({ rot: '1' }).success).toBe(false);
  });
});

describe('TitleSchema', () => {
  it('accepts a minimal title', () => {
    expect(TitleSchema.safeParse(title).success).toBe(true);
  });
  it('accepts plain-string mediaType and languagePreference values', () => {
    const parsed = TitleSchema.safeParse({
      ...title,
      mediaType: 'series',
      languagePreference: 'english_preferred',
    });
    expect(parsed.success).toBe(true);
  });
  it('carries the runtime and original language that picking a release needs', () => {
    const full = { ...title, runtimeMinutes: 116, originalLanguage: 'en' };
    expect(TitleSchema.safeParse(full).success).toBe(true);
    expect(TitleSchema.safeParse({ ...full, runtimeMinutes: 0 }).success).toBe(false);
    expect(TitleSchema.safeParse({ ...full, originalLanguage: 'English' }).success).toBe(false);
  });
  it('rejects missing ids, bad years and unknown keys', () => {
    expect(TitleSchema.safeParse({ ...title, id: 'nope' }).success).toBe(false);
    expect(TitleSchema.safeParse({ ...title, year: 1799 }).success).toBe(false);
    expect(TitleSchema.safeParse({ ...title, extra: 1 }).success).toBe(false);
  });
});

describe('SeasonSchema', () => {
  const season = {
    id: uuid,
    titleId: uuid,
    seasonNumber: 1,
    monitored: true,
    episodeCount: 12,
    createdAt: now,
    updatedAt: now,
  };
  it('accepts a season', () => {
    expect(SeasonSchema.safeParse(season).success).toBe(true);
  });
  it('rejects negative season numbers and fractional counts', () => {
    expect(SeasonSchema.safeParse({ ...season, seasonNumber: -1 }).success).toBe(false);
    expect(SeasonSchema.safeParse({ ...season, episodeCount: 1.5 }).success).toBe(false);
  });
});

describe('EpisodeSchema', () => {
  const episode = {
    id: uuid,
    titleId: uuid,
    seasonNumber: 1,
    episodeNumber: 2,
    monitored: true,
    createdAt: now,
    updatedAt: now,
  };
  it('accepts an episode, with or without an absolute number', () => {
    expect(EpisodeSchema.safeParse(episode).success).toBe(true);
    expect(EpisodeSchema.safeParse({ ...episode, absoluteNumber: 14 }).success).toBe(true);
  });
  it('rejects episode numbers below 1', () => {
    expect(EpisodeSchema.safeParse({ ...episode, episodeNumber: 0 }).success).toBe(false);
  });
});

describe('GamePlatformSchema', () => {
  it('accepts every listed platform', () => {
    for (const value of [
      'windows',
      'macos',
      'linux',
      'android',
      'switch',
      'switch_2',
      'wii',
      'wii_u',
      'gamecube',
      'n64',
      'snes',
      'nes',
      'game_boy',
      'game_boy_advance',
      'nintendo_ds',
      'nintendo_3ds',
      'ps1',
      'ps2',
      'ps3',
      'ps4',
      'ps5',
      'psp',
      'ps_vita',
      'xbox',
      'xbox_360',
      'xbox_one',
      'xbox_series',
      'dreamcast',
      'mega_drive',
      'other',
    ] as const) {
      expect(GamePlatformSchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects removed and unknown platforms', () => {
    expect(GamePlatformSchema.safeParse('stadium').success).toBe(false);
    expect(GamePlatformSchema.safeParse('playstation').success).toBe(false);
    expect(GamePlatformSchema.safeParse('ios').success).toBe(false);
    expect(GamePlatformSchema.safeParse('nintendo_switch').success).toBe(false);
  });
});

describe('librarySectionOf', () => {
  it('puts an anime film with the films, and any other anime with TV', () => {
    expect(librarySectionOf({ mediaType: 'film' })).toBe('films');
    expect(librarySectionOf({ mediaType: 'series' })).toBe('tv');
    expect(librarySectionOf({ mediaType: 'anime', format: 'movie' })).toBe('films');
    for (const format of ['tv', 'ova', 'ona', 'special'] as const) {
      expect(librarySectionOf({ mediaType: 'anime', format })).toBe('tv');
    }
    // Until AniList has said what it is.
    expect(librarySectionOf({ mediaType: 'anime' })).toBe('tv');
    expect(librarySectionOf({ mediaType: 'music' })).toBeUndefined();
  });
});

describe('keepsTitleFolder', () => {
  it('is for films, series and anime, which have one folder per title', () => {
    expect(MediaTypeSchema.options.filter(keepsTitleFolder)).toEqual(['film', 'series', 'anime']);
  });
});

describe('Title.folder', () => {
  it('is optional, and a non-empty string when there', () => {
    expect(TitleSchema.safeParse(title).success).toBe(true);
    expect(TitleSchema.safeParse({ ...title, folder: '/media/TV Shows/Doctor Who' }).success).toBe(
      true,
    );
    expect(TitleSchema.safeParse({ ...title, folder: '' }).success).toBe(false);
  });
});
