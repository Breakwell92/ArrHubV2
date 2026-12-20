import { describe, expect, it } from 'vitest';
import {
  compareQuality,
  QualityProfileSchema,
  QualitySchema,
  QualitySizeLimitSchema,
} from './quality.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';

const profile = {
  id: uuid,
  name: 'HD-1080p',
  allowedQualities: ['480p', '720p', '1080p'],
  sizeLimits: [{ quality: '720p', minMbPerMinute: 5, preferredMbPerMinute: 8, maxMbPerMinute: 12 }],
  allowUpgrades: true,
  createdAt: now,
  updatedAt: now,
};

describe('QualitySchema', () => {
  it('accepts a quality with resolution and codec', () => {
    expect(
      QualitySchema.safeParse({
        name: '1080p BluRay',
        resolution: 1080,
        source: 'BluRay',
        codec: 'x264',
        order: 10,
      }).success,
    ).toBe(true);
  });
  it('accepts music and game qualities without resolution or codec', () => {
    expect(QualitySchema.safeParse({ name: 'FLAC', source: 'lossless', order: 5 }).success).toBe(
      true,
    );
    expect(QualitySchema.safeParse({ name: 'ROM', source: 'dump', order: 1 }).success).toBe(true);
  });
  it('rejects a missing name and negative order', () => {
    expect(QualitySchema.safeParse({ source: 'web', order: 1 }).success).toBe(false);
    expect(QualitySchema.safeParse({ name: 'x', source: 'web', order: -1 }).success).toBe(false);
  });
});

describe('compareQuality', () => {
  it('orders by order first', () => {
    const low = QualitySchema.parse({ name: 'low', source: 'web', resolution: 2160, order: 1 });
    const high = QualitySchema.parse({ name: 'high', source: 'web', resolution: 480, order: 5 });
    expect(compareQuality(low, high)).toBeLessThan(0);
    expect(compareQuality(high, low)).toBeGreaterThan(0);
  });
  it('then by resolution, missing counting as 0', () => {
    const noResolution = QualitySchema.parse({ name: 'FLAC', source: 'lossless', order: 3 });
    const video = QualitySchema.parse({ name: '720p', source: 'web', resolution: 720, order: 3 });
    expect(compareQuality(noResolution, video)).toBeLessThan(0);
    expect(compareQuality(video, noResolution)).toBeGreaterThan(0);
  });
  it('then by name', () => {
    const a = QualitySchema.parse({ name: '720p A', source: 'web', order: 3 });
    const b = QualitySchema.parse({ name: '720p B', source: 'web', order: 3 });
    expect(compareQuality(a, b)).toBeLessThan(0);
    expect(compareQuality(a, a)).toBe(0);
  });
});

describe('QualitySizeLimitSchema', () => {
  it('accepts min only, and min/preferred/max in order', () => {
    expect(QualitySizeLimitSchema.safeParse({ quality: '720p', minMbPerMinute: 5 }).success).toBe(
      true,
    );
    expect(
      QualitySizeLimitSchema.safeParse({
        quality: '720p',
        minMbPerMinute: 5,
        preferredMbPerMinute: 8,
        maxMbPerMinute: 12,
      }).success,
    ).toBe(true);
  });
  it('rejects preferred below min and max below min or preferred', () => {
    expect(
      QualitySizeLimitSchema.safeParse({
        quality: '720p',
        minMbPerMinute: 5,
        preferredMbPerMinute: 4,
      }).success,
    ).toBe(false);
    expect(
      QualitySizeLimitSchema.safeParse({
        quality: '720p',
        minMbPerMinute: 5,
        preferredMbPerMinute: 8,
        maxMbPerMinute: 7,
      }).success,
    ).toBe(false);
    expect(
      QualitySizeLimitSchema.safeParse({ quality: '720p', minMbPerMinute: 5, maxMbPerMinute: 4 })
        .success,
    ).toBe(false);
  });
});

describe('QualityProfileSchema', () => {
  it('accepts a profile', () => {
    expect(QualityProfileSchema.safeParse(profile).success).toBe(true);
  });
  it('rejects size limits naming qualities outside allowedQualities', () => {
    expect(
      QualityProfileSchema.safeParse({
        ...profile,
        sizeLimits: [{ quality: '2160p', minMbPerMinute: 20 }],
      }).success,
    ).toBe(false);
  });
  it('rejects duplicate allowedQualities and preferred qualities outside allowedQualities', () => {
    expect(
      QualityProfileSchema.safeParse({ ...profile, allowedQualities: ['720p', '720p'] }).success,
    ).toBe(false);
    expect(
      QualityProfileSchema.safeParse({ ...profile, preferredQualities: ['2160p'] }).success,
    ).toBe(false);
  });
  it('rejects duplicate size limits for one quality', () => {
    expect(
      QualityProfileSchema.safeParse({
        ...profile,
        sizeLimits: [
          { quality: '720p', minMbPerMinute: 5 },
          { quality: '720p', minMbPerMinute: 6 },
        ],
      }).success,
    ).toBe(false);
  });
});
