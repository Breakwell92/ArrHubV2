import type { IndexerId, ReleaseId } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import type { ShortlistRelease, ShortlistTitle } from '../filters/filters.js';
import { nearestOffers, qualityTier } from './offers.js';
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
  releaseName: `Film.2020-GRP${String(n)}`,
  indexerId: uuid(100) as IndexerId,
  sizeBytes: 5000 * mb,
  seeders: 20,
  ...fields,
  parsed: {
    rawTitle: `Film.2020-GRP${String(n)}`,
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

// 1080p only. 100 minutes: at most 10,000 MB for WEBDL-1080p and 15,000 MB for Bluray-1080p.
const title: ShortlistTitle = {
  profile: {
    allowedQualities: ['WEBDL-1080p', 'Bluray-1080p'],
    sizeLimits: [
      { quality: 'WEBDL-1080p', minMbPerMinute: 10, preferredMbPerMinute: 50, maxMbPerMinute: 100 },
      {
        quality: 'Bluray-1080p',
        minMbPerMinute: 10,
        preferredMbPerMinute: 50,
        maxMbPerMinute: 150,
      },
    ],
  },
  runtime: { mediaType: 'film', minutes: 100 },
};

const offerIds = (offers: ReturnType<typeof nearestOffers>) =>
  offers.map(({ kind, entry }) => [kind, entry.releaseId]);

describe('nearestOffers', () => {
  it('offers the release least over its size limit', () => {
    const releases = [
      release(1, { sizeBytes: 12_000 * mb }),
      release(2, { sizeBytes: 11_000 * mb }),
      // 20% over its own, larger limit: further than release 2's 10%.
      release(3, { sizeBytes: 18_000 * mb }, { quality: 'Bluray-1080p' }),
    ];
    const [offer] = nearestOffers(releases, title, { now });
    expect(offer).toMatchObject({
      kind: 'over_size',
      overBytes: 1000 * mb,
      maxBytes: 10_000 * mb,
      entry: {
        releaseId: uuid(2),
        meetsRequirements: false,
        reasons: expect.arrayContaining(['1.0 GB over the 9.8 GB size limit']) as string[],
      },
    });
  });

  it('offers the best release one tier lower, within its default size', () => {
    const releases = [
      release(1, {}, { quality: 'WEBDL-720p' }),
      release(2, {}, { quality: 'Bluray-720p' }),
      // Over Radarr's 100 MB per minute for 720p.
      release(3, { sizeBytes: 11_000 * mb }, { quality: 'Bluray-720p' }),
      // Two tiers lower.
      release(4, {}, { quality: 'DVD' }),
    ];
    expect(buildShortlist(releases, title).entries).toEqual([]);
    const offers = nearestOffers(releases, title, { now });
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({
      kind: 'lower_quality',
      quality: 'Bluray-720p',
      entry: {
        releaseId: uuid(2),
        meetsRequirements: false,
        reasons: expect.arrayContaining([
          'Bluray-720p is one tier below what the profile allows',
        ]) as string[],
      },
    });
  });

  it('gives both offers when it can', () => {
    const releases = [
      release(1, { sizeBytes: 11_000 * mb }),
      release(2, {}, { quality: 'WEBDL-720p' }),
    ];
    expect(offerIds(nearestOffers(releases, title, { now }))).toEqual([
      ['over_size', uuid(1)],
      ['lower_quality', uuid(2)],
    ]);
  });

  it('never relaxes language, the blocklist or seeders', () => {
    const releases = [
      release(1, { sizeBytes: 11_000 * mb }),
      release(2, { sizeBytes: 11_000 * mb }),
      release(3, { sizeBytes: 11_000 * mb, seeders: 0 }),
      release(4, {}, { quality: 'WEBDL-720p' }),
      release(5, {}, { quality: 'WEBDL-720p' }),
    ];
    const offers = nearestOffers(releases, title, {
      now,
      blocklist: [
        { releaseName: releases[0]?.releaseName ?? '', reason: 'manual' },
        { releaseName: releases[3]?.releaseName ?? '', reason: 'manual' },
      ],
      language: (candidate) =>
        [uuid(2), uuid(5)].includes(candidate.id)
          ? { ok: false, reason: 'No English audio' }
          : { ok: true },
    });
    expect(offers).toEqual([]);
  });

  it('offers nothing lower than the lowest tier', () => {
    const any = { ...title, profile: { allowedQualities: ['CAM', 'WEBDL-1080p'], sizeLimits: [] } };
    expect(nearestOffers([release(1, {}, { quality: 'TELESYNC' })], any)).toEqual([]);
  });

  it('offers nothing with no releases', () => {
    expect(nearestOffers([], title)).toEqual([]);
  });
});

describe('qualityTier', () => {
  it('groups qualities by resolution, with remux in its own', () => {
    expect(qualityTier('CAM')).toBe(0);
    expect(qualityTier('WEBDL-480p')).toBe(1);
    expect(qualityTier('HDTV-720p')).toBe(2);
    expect(qualityTier('Remux-1080p')).toBe(3);
    expect(qualityTier('WEBDL-2160p')).toBe(4);
    expect(qualityTier(undefined)).toBeUndefined();
  });
});
