import type { IndexerId, ReleaseId } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import type { ShortlistRelease, ShortlistTitle } from '../filters/filters.js';
import {
  ageFit,
  defaultWeights,
  explainScore,
  qualityFit,
  scoreRelease,
  sizeFit,
} from './score.js';

const mb = 1024 * 1024;
const now = new Date('2026-12-20T00:00:00Z');

const release = (
  fields: Partial<Omit<ShortlistRelease, 'parsed'>> = {},
  parsed: Partial<ShortlistRelease['parsed']> = {},
): ShortlistRelease => ({
  id: '00000000-0000-4000-8000-000000000001' as ReleaseId,
  releaseName: 'Film.2020.1080p.WEB-DL-GRP',
  indexerId: '00000000-0000-4000-8000-000000000100' as IndexerId,
  sizeBytes: 5000 * mb,
  seeders: 100,
  publishDate: '2026-12-20T00:00:00.000Z',
  ...fields,
  parsed: {
    rawTitle: 'Film.2020.1080p.WEB-DL-GRP',
    alternativeTitles: [],
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    quality: 'WEBDL-1080p',
    releaseGroup: 'GRP',
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: [],
    proper: false,
    repack: false,
    ...parsed,
  },
});

// 100 minutes: 1000 MB minimum, 5000 MB preferred, 10,000 MB maximum.
const title: ShortlistTitle = {
  profile: {
    allowedQualities: ['WEBDL-720p', 'WEBDL-1080p', 'Bluray-1080p'],
    sizeLimits: [
      { quality: 'WEBDL-1080p', minMbPerMinute: 10, preferredMbPerMinute: 50, maxMbPerMinute: 100 },
    ],
  },
  runtime: { mediaType: 'film', minutes: 100 },
};

describe('scoreRelease', () => {
  it('gives every point to a best-case release', () => {
    const best = release({}, { quality: 'Bluray-1080p' });
    const limited = { ...title, profile: { ...title.profile, sizeLimits: [] } };
    // No size limit for Bluray-1080p here, so size is neutral.
    expect(scoreRelease(best, limited, { now, reputation: () => 1 })).toEqual({
      total: 90,
      parts: { quality: 50, size: 10, seeders: 15, age: 5, reputation: 10 },
    });
  });

  it('splits the score into parts that add up to the total', () => {
    const score = scoreRelease(release({ seeders: 9 }), title, { now });
    const { quality, size, seeders, age, reputation } = score.parts;
    expect(score.parts).toEqual({ quality: 25, size: 20, seeders: 7.5, age: 5, reputation: 5 });
    expect(score.total).toBe(quality + size + seeders + age + reputation);
  });

  it('ranks quality by the profile order', () => {
    expect(qualityFit('WEBDL-720p', title.profile)).toBe(0);
    expect(qualityFit('WEBDL-1080p', title.profile)).toBe(0.5);
    expect(qualityFit('Bluray-1080p', title.profile)).toBe(1);
    expect(qualityFit('CAM', title.profile)).toBe(0);
    expect(qualityFit('CAM', { allowedQualities: ['CAM'], sizeLimits: [] })).toBe(1);
  });

  it('likes the preferred size best', () => {
    const at = (megabytes: number) =>
      scoreRelease(release({ sizeBytes: megabytes * mb }), title, { now }).parts.size;
    expect(at(5000)).toBe(20);
    expect(at(3000)).toBe(10);
    expect(at(7500)).toBe(10);
    expect(at(1000)).toBe(0);
    expect(at(10_000)).toBe(0);
    expect(at(20_000)).toBe(0);
  });

  it('falls slowly above the preferred size when there is no maximum', () => {
    const range = { minutes: 100, episodes: 1, estimated: false, minBytes: 0, preferredBytes: 100 };
    expect(sizeFit({ ok: true, range }, 200)).toBe(0.5);
    expect(sizeFit({ ok: true, skipped: 'no_size' }, 0)).toBe(0.5);
  });

  it('scores seeders on a log scale', () => {
    const seeders = (count?: number) => {
      const scored = release({ seeders: count ?? 0 });
      if (count === undefined) delete scored.seeders;
      return scoreRelease(scored, title, { now }).parts.seeders;
    };
    expect(seeders()).toBe(0);
    expect(seeders(0)).toBe(0);
    expect(seeders(9)).toBe(7.5);
    expect(seeders(100)).toBe(15);
    expect(seeders(5000)).toBe(15);
  });

  it('halves the age points each year, and is neutral with no date', () => {
    expect(ageFit(0)).toBe(1);
    expect(ageFit(365)).toBe(0.5);
    const old = release({ publishDate: '2025-12-20T00:00:00.000Z' });
    expect(scoreRelease(old, title, { now }).parts.age).toBe(2.5);
    const undated = release();
    delete undated.publishDate;
    expect(scoreRelease(undated, title, { now }).parts.age).toBe(2.5);
  });

  it('keeps reputation neutral until a hook gives it', () => {
    expect(scoreRelease(release(), title, { now }).parts.reputation).toBe(5);
    expect(scoreRelease(release(), title, { now, reputation: () => 0 }).parts.reputation).toBe(0);
    expect(scoreRelease(release(), title, { now, reputation: () => 7 }).parts.reputation).toBe(10);
  });

  it('takes weights from settings', () => {
    const score = scoreRelease(release(), title, { now, weights: { quality: 0, seeders: 50 } });
    expect(score.parts.quality).toBe(0);
    expect(score.parts.seeders).toBe(50);
  });

  it('has default weights that add up to 100', () => {
    const { quality, size, seeders, age, reputation } = defaultWeights;
    expect(quality + size + seeders + age + reputation).toBe(100);
  });
});

describe('explainScore', () => {
  it('names each part with its points', () => {
    const scored = release({ seeders: 9, publishDate: '2026-12-10T00:00:00.000Z' });
    const score = scoreRelease(scored, title, { now });
    expect(explainScore(scored, score, { now })).toEqual([
      'Quality WEBDL-1080p: 25 of 50',
      'Size 4.9 GB: 20 of 20',
      'Seeders 9: 7.5 of 15',
      'Age 10 days: 4.9 of 5',
      'Group GRP: 5 of 10',
    ]);
  });
});
