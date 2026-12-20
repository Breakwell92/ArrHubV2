import { ShortlistSchema } from '@arrhub/contracts';
import type { IndexerId, ReleaseId } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import type { ShortlistRelease, ShortlistTitle } from '../filters/filters.js';
import { buildShortlist } from './shortlist.js';

const mb = 1024 * 1024;
const now = new Date('2026-12-20T00:00:00Z');
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const release = (
  n: number,
  fields: Partial<Omit<ShortlistRelease, 'parsed'>> = {},
  parsed: Partial<ShortlistRelease['parsed']> = {},
): ShortlistRelease => ({
  id: uuid(n) as ReleaseId,
  releaseName: `Film.2020.1080p.WEB-DL-GRP${String(n)}`,
  indexerId: uuid(100) as IndexerId,
  sizeBytes: 5000 * mb,
  seeders: n,
  publishDate: '2026-12-01T00:00:00.000Z',
  ...fields,
  parsed: {
    rawTitle: `Film.2020.1080p.WEB-DL-GRP${String(n)}`,
    alternativeTitles: [],
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    quality: 'WEBDL-1080p',
    audioLanguages: [],
    subtitleLanguages: [],
    languageTokens: [],
    proper: false,
    repack: false,
    ...parsed,
  },
});

const title: ShortlistTitle = {
  profile: {
    allowedQualities: ['WEBDL-720p', 'WEBDL-1080p'],
    sizeLimits: [
      { quality: 'WEBDL-1080p', minMbPerMinute: 10, preferredMbPerMinute: 50, maxMbPerMinute: 100 },
    ],
  },
  runtime: { mediaType: 'film', minutes: 100 },
};

describe('buildShortlist', () => {
  it('keeps the top ten by score, best first', () => {
    const releases = Array.from({ length: 12 }, (_, index) => release(index + 1));
    const { entries, rejected, scores } = buildShortlist(releases, title, { now });
    expect(entries.map(({ releaseId }) => releaseId)).toEqual(
      Array.from({ length: 10 }, (_, index) => uuid(12 - index)),
    );
    expect(rejected).toEqual([]);
    expect(scores.size).toBe(10);
    const totals = entries.map(({ score }) => score);
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
  });

  it('gives each entry its score, parts and release facts', () => {
    const { entries, scores } = buildShortlist([release(9)], title, { now });
    const score = scores.get(uuid(9) as ReleaseId);
    expect(entries).toEqual([
      {
        releaseId: uuid(9),
        score: score?.total,
        reasons: [
          'Quality WEBDL-1080p: 50 of 50',
          'Size 4.9 GB: 20 of 20',
          'Seeders 9: 7.5 of 15',
          'Age 19 days: 4.8 of 5',
          'Group unknown: 5 of 10',
        ],
        meetsRequirements: true,
        qualityName: 'WEBDL-1080p',
        sizeBytes: 5000 * mb,
        seeders: 9,
      },
    ]);
    expect(score?.total).toBe(87.3);
  });

  it('lists every rejected release with its first failure', () => {
    const releases = [
      release(1),
      release(2, {}, { quality: 'CAM' }),
      release(3, { sizeBytes: 20_000 * mb }),
      release(4, { seeders: 0 }),
      release(5),
      release(6),
    ];
    const { entries, rejected } = buildShortlist(releases, title, {
      now,
      blocklist: [{ releaseName: releases[4]?.releaseName ?? '', reason: 'manual' }],
      language: (candidate) =>
        candidate.id === uuid(6) ? { ok: false, reason: 'No English audio' } : { ok: true },
    });
    expect(entries.map(({ releaseId }) => releaseId)).toEqual([uuid(1)]);
    expect(rejected).toEqual([
      { releaseId: uuid(2), code: 'quality', reason: 'CAM is not allowed by the profile' },
      { releaseId: uuid(3), code: 'too_big', reason: '19.5 GB is over the 9.8 GB limit' },
      { releaseId: uuid(4), code: 'seeders', reason: '0 seeders, under the minimum of 1' },
      { releaseId: uuid(5), code: 'blocklisted', reason: 'Blocklisted (manual)' },
      { releaseId: uuid(6), code: 'language', reason: 'No English audio' },
    ]);
  });

  it('files a season pack with no episode count under too_big, with its own reason', () => {
    const series = { ...title, runtime: { mediaType: 'series' as const, minutes: 45 } };
    const pack = release(1, {}, { seasons: [1], complete: true });
    expect(buildShortlist([pack], series).rejected).toEqual([
      {
        releaseId: uuid(1),
        code: 'too_big',
        reason: 'A season pack with no episode count cannot be size checked',
      },
    ]);
  });

  it('keeps the language verdict', () => {
    const verdict = {
      audioLanguages: [],
      subtitleLanguages: [],
      confidence: 0.9,
      decidingStage: 'release_name' as const,
      reasons: ['Dual audio'],
      signals: [],
      checkedAt: '2026-12-20T00:00:00.000Z',
    };
    const { entries } = buildShortlist([release(1)], title, {
      language: () => ({ ok: true, verdict }),
    });
    expect(entries[0]?.verdict).toBe(verdict);
  });

  it('takes each release once, and makes a valid shortlist', () => {
    const releases = [release(1), release(1), release(2, {}, { quality: 'CAM' })];
    const { entries, rejected } = buildShortlist(releases, title, { now });
    expect(entries).toHaveLength(1);
    const shortlist = {
      id: uuid(500),
      titleId: uuid(600),
      entries,
      rejected,
      createdAt: '2026-12-20T00:00:00.000Z',
    };
    expect(ShortlistSchema.safeParse(shortlist).success).toBe(true);
  });

  it('breaks ties by seeders, then size', () => {
    const releases = [
      release(1, { seeders: 10, sizeBytes: 5000 * mb }),
      release(2, { seeders: 10, sizeBytes: 5000 * mb + 1 }),
    ];
    const same = { now, weights: { quality: 0, size: 0, seeders: 0, age: 0 } };
    expect(buildShortlist(releases, title, same).entries.map(({ releaseId }) => releaseId)).toEqual(
      [uuid(1), uuid(2)],
    );
  });

  it('is empty with no releases', () => {
    expect(buildShortlist([], title)).toMatchObject({ entries: [], rejected: [] });
  });
});
