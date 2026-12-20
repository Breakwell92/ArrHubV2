import { describe, expect, it } from 'vitest';
import { qualities } from './qualities.js';
import { setTierLimit, sizeTierOf, sizeTiers } from './tiers.js';

describe('sizeTierOf', () => {
  it.each([
    ['CAM', 'other'],
    ['BR-DISK', 'other'],
    ['Raw-HD', 'other'],
    ['Bluray-576p', 'sd'],
    ['WEBRip-480p', 'sd'],
    ['HDTV-720p', '720p'],
    ['WEBDL-1080p', '1080p'],
    ['Remux-1080p', 'remux-1080p'],
    ['Bluray-2160p', '2160p'],
    ['Remux-2160p', 'remux-2160p'],
  ])('puts %s in %s', (quality, tier) => {
    expect(sizeTierOf(quality)).toBe(tier);
  });

  it('has a tier for every quality', () => {
    const keys = sizeTiers.map(({ key }) => key as string);
    for (const { name } of qualities) expect(keys).toContain(sizeTierOf(name));
  });
});

describe('setTierLimit', () => {
  const profile = {
    allowedQualities: ['HDTV-720p', 'HDTV-1080p', 'WEBDL-1080p', 'Remux-1080p'],
    sizeLimits: [
      { quality: 'HDTV-720p', minMbPerMinute: 1 },
      { quality: 'WEBDL-1080p', minMbPerMinute: 2 },
    ],
  };

  it('sets every allowed quality of the tier, and keeps the rest', () => {
    expect(setTierLimit(profile, '1080p', { minMbPerMinute: 5, maxMbPerMinute: 60 })).toEqual([
      { quality: 'HDTV-720p', minMbPerMinute: 1 },
      { quality: 'HDTV-1080p', minMbPerMinute: 5, maxMbPerMinute: 60 },
      { quality: 'WEBDL-1080p', minMbPerMinute: 5, maxMbPerMinute: 60 },
    ]);
  });

  it('clears the tier', () => {
    expect(setTierLimit(profile, '1080p', undefined)).toEqual([
      { quality: 'HDTV-720p', minMbPerMinute: 1 },
    ]);
  });
});
