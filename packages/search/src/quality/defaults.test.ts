import { QualityProfileSchema } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { defaultProfileName, defaultProfiles, defaultSizeLimit } from './defaults.js';
import { isQuality } from './qualities.js';

const stored = {
  id: '00000000-0000-4000-8000-000000000001',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

describe('defaultProfiles', () => {
  it.each(['film', 'series', 'anime'] as const)('gives valid %s profiles', (mediaType) => {
    const profiles = defaultProfiles(mediaType);
    expect(profiles.map(({ name }) => name.split(' ').slice(1).join(' '))).toEqual([
      'Any',
      'SD',
      'HD-720p',
      'HD-1080p',
      'Ultra-HD',
      'HD - 720p/1080p',
    ]);
    for (const profile of profiles) {
      expect(() => QualityProfileSchema.parse({ ...profile, ...stored })).not.toThrow();
      expect(profile.allowedQualities.every(isQuality)).toBe(true);
      expect(profile.sizeLimits.map(({ quality }) => quality)).toEqual(profile.allowedQualities);
    }
  });

  it("matches Radarr's films", () => {
    const hd = defaultProfiles('film').find(({ name }) => name === 'Films HD-1080p');
    expect(hd).toMatchObject({
      allowedQualities: [
        'HDTV-1080p',
        'WEBDL-1080p',
        'WEBRip-1080p',
        'Bluray-1080p',
        'Remux-1080p',
      ],
      upgradeUntilQuality: 'Bluray-1080p',
      allowUpgrades: false,
    });
    expect(hd?.sizeLimits[1]).toEqual({
      quality: 'WEBDL-1080p',
      minMbPerMinute: 0,
      preferredMbPerMinute: 95,
      maxMbPerMinute: 100,
    });
    expect(hd?.sizeLimits[3]).toEqual({ quality: 'Bluray-1080p', minMbPerMinute: 0 });
  });

  it("matches Sonarr's series, in Sonarr's order", () => {
    const any = defaultProfiles('series').find(({ name }) => name === 'Series Any');
    expect(any?.allowedQualities.indexOf('HDTV-1080p')).toBeLessThan(
      any?.allowedQualities.indexOf('WEBDL-720p') ?? 0,
    );
    expect(any?.upgradeUntilQuality).toBe('SDTV');
  });

  it('gives music profiles by format and bitrate, Any first', () => {
    const profiles = defaultProfiles('music');
    expect(profiles.map(({ name }) => name)).toEqual([
      'Music Any',
      'Music Lossless',
      'Music Standard',
    ]);
    for (const profile of profiles) {
      expect(() => QualityProfileSchema.parse({ ...profile, ...stored })).not.toThrow();
      expect(profile.allowedQualities.every(isQuality)).toBe(true);
      expect(profile).toMatchObject({ mediaType: 'music', allowUpgrades: false });
    }
    const lossless = profiles[1];
    expect(lossless?.allowedQualities).toEqual([
      'FLAC',
      'ALAC',
      'APE',
      'WavPack',
      'WAV',
      'FLAC 24bit',
      'ALAC 24bit',
      'DSD',
    ]);
    expect(profiles[0]?.allowedQualities.at(-1)).toBe('DSD');
    expect(profiles[0]?.allowedQualities[0]).toBe('MP3-128');
  });

  it('has none for games', () => {
    expect(defaultProfiles('game')).toEqual([]);
  });

  it('names the default of each type', () => {
    expect(defaultProfileName('film')).toBe('Films HD-1080p');
    expect(defaultProfileName('music')).toBe('Music Any');
    expect(defaultProfileName('game')).toBeUndefined();
  });
});

describe('defaultSizeLimit', () => {
  it('differs between films and series', () => {
    expect(defaultSizeLimit('film', 'Bluray-1080p')).toEqual({
      quality: 'Bluray-1080p',
      minMbPerMinute: 0,
    });
    expect(defaultSizeLimit('anime', 'Bluray-1080p')).toEqual({
      quality: 'Bluray-1080p',
      minMbPerMinute: 4,
      preferredMbPerMinute: 95,
      maxMbPerMinute: 155,
    });
    expect(defaultSizeLimit('series', 'CAM')).toBeUndefined();
    expect(defaultSizeLimit('game', 'SDTV')).toBeUndefined();
  });
});
