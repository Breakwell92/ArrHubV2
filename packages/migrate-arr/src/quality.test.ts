import { describe, expect, it } from 'vitest';
import { QualityDefinitionSchema, QualityProfileSchema } from './arr.js';
import { convertProfile, qualityName, sameProfile } from './quality.js';
import { radarr, sonarr } from './testing/fixtures.js';

const profiles = (app: typeof radarr | typeof sonarr) =>
  app['api/v3/qualityprofile'].map((profile) => QualityProfileSchema.parse(profile));
const definitions = (app: typeof radarr | typeof sonarr) =>
  app['api/v3/qualitydefinition'].map((definition) => QualityDefinitionSchema.parse(definition));

describe('qualityName', () => {
  it("uses V2's names", () => {
    expect(qualityName('Bluray-1080p')).toBe('Bluray-1080p');
    expect(qualityName('Bluray-2160p Remux')).toBe('Remux-2160p');
    expect(qualityName('Unknown')).toBeUndefined();
  });
});

describe('convertProfile', () => {
  it('keeps the allowed qualities lowest first, the cutoff and the size limits', () => {
    const [hd] = profiles(radarr);
    expect(hd && convertProfile(hd, 'Films HD-1080p', definitions(radarr))).toEqual({
      name: 'Films HD-1080p',
      allowedQualities: ['HDTV-1080p', 'WEBDL-1080p', 'WEBRip-1080p', 'Bluray-1080p'],
      sizeLimits: [
        { quality: 'HDTV-1080p', minMbPerMinute: 4, preferredMbPerMinute: 95, maxMbPerMinute: 100 },
        {
          quality: 'WEBDL-1080p',
          minMbPerMinute: 4,
          preferredMbPerMinute: 95,
          maxMbPerMinute: 100,
        },
        {
          quality: 'WEBRip-1080p',
          minMbPerMinute: 4,
          preferredMbPerMinute: 95,
          maxMbPerMinute: 100,
        },
        { quality: 'Bluray-1080p', minMbPerMinute: 4 },
      ],
      upgradeUntilQuality: 'Bluray-1080p',
      allowUpgrades: true,
    });
  });

  it('takes the lowest quality of a cutoff group, and maps Sonarr remuxes', () => {
    const ultra = profiles(radarr).find(({ name }) => name === 'Ultra-HD');
    const ultraHd = ultra && convertProfile(ultra, 'Films Ultra-HD', []);
    if (typeof ultraHd !== 'object') throw new Error('not converted');
    expect(ultraHd.upgradeUntilQuality).toBe('WEBDL-2160p');
    expect(ultraHd.sizeLimits).toContainEqual({ quality: 'Remux-2160p', minMbPerMinute: 0 });
    const [series] = profiles(sonarr);
    const converted = series && convertProfile(series, 'Series HD-1080p', definitions(sonarr));
    expect(converted).toMatchObject({
      allowedQualities: [
        'HDTV-1080p',
        'WEBDL-1080p',
        'WEBRip-1080p',
        'Bluray-1080p',
        'Remux-1080p',
      ],
      upgradeUntilQuality: 'WEBDL-1080p',
    });
    expect(typeof converted === 'object' && sameProfile(converted, converted)).toBe(true);
  });

  it('says why when no allowed quality is known', () => {
    const anything = profiles(radarr).find(({ name }) => name === 'Anything');
    expect(anything && convertProfile(anything, 'Films Anything', [])).toBe(
      'It allows no quality ArrHub knows',
    );
  });
});
