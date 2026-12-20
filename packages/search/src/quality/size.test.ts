import type { QualityProfile } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { checkSize, gbToMbPerMinute, mbPerMinuteToGb, sizeLimitInGb } from './size.js';
import type { SizeRelease } from './size.js';

const mb = 1024 * 1024;
const gb = 1024 * mb;

const profile: Pick<QualityProfile, 'sizeLimits'> = {
  sizeLimits: [
    { quality: 'WEBDL-1080p', minMbPerMinute: 10, preferredMbPerMinute: 50, maxMbPerMinute: 100 },
    { quality: 'Remux-1080p', minMbPerMinute: 35 },
  ],
};

const release = (sizeBytes: number, parsed: Partial<SizeRelease['parsed']> = {}): SizeRelease => ({
  sizeBytes,
  parsed: {
    quality: 'WEBDL-1080p',
    seasons: [],
    episodes: [],
    absoluteEpisodes: [],
    complete: false,
    ...parsed,
  },
});

describe('checkSize', () => {
  it('multiplies the limit by a film runtime', () => {
    const check = checkSize(release(5 * gb), profile, { mediaType: 'film', minutes: 100 });
    expect(check).toEqual({
      ok: true,
      range: {
        minutes: 100,
        episodes: 1,
        estimated: false,
        minBytes: 1000 * mb,
        preferredBytes: 5000 * mb,
        maxBytes: 10_000 * mb,
      },
    });
  });

  it('refuses a release outside the limit', () => {
    const film = { mediaType: 'film', minutes: 100 } as const;
    expect(checkSize(release(999 * mb), profile, film)).toMatchObject({
      ok: false,
      reason: 'too_small',
    });
    expect(checkSize(release(10_001 * mb), profile, film)).toMatchObject({
      ok: false,
      reason: 'too_large',
    });
    expect(checkSize(release(10_000 * mb), profile, film).ok).toBe(true);
  });

  it('has no maximum when the limit has none', () => {
    const remux = release(200 * gb, { quality: 'Remux-1080p' });
    expect(checkSize(remux, profile, { mediaType: 'film', minutes: 100 }).ok).toBe(true);
  });

  it('guesses a runtime the title does not have yet, and says so', () => {
    for (const [mediaType, minutes] of [
      ['film', 110],
      ['series', 45],
      ['anime', 24],
    ] as const) {
      const check = checkSize(release(gb, { episodes: [1] }), profile, { mediaType, minutes: 0 });
      expect(check).toMatchObject({ range: { minutes, estimated: true } });
    }
  });

  it('counts the episodes a name holds', () => {
    const series = { mediaType: 'series', minutes: 45 } as const;
    const double = release(gb, { seasons: [1], episodes: [1, 2] });
    expect(checkSize(double, profile, series)).toMatchObject({ range: { minutes: 90 } });
    const anime = release(gb, { absoluteEpisodes: [13, 14, 15] });
    expect(checkSize(anime, profile, { mediaType: 'anime', minutes: 24 })).toMatchObject({
      range: { minutes: 72, episodes: 3 },
    });
  });

  it('judges a season pack per episode, once it knows how many', () => {
    const pack = release(30 * gb, { seasons: [1] });
    const series = { mediaType: 'series', minutes: 45 } as const;
    expect(checkSize(pack, profile, series)).toEqual({ ok: false, reason: 'unknown_episodes' });
    // 30 GB is too much for one 45 minute episode, but fine for ten.
    expect(checkSize(pack, profile, { ...series, episodes: 1 }).ok).toBe(false);
    expect(checkSize(pack, profile, { ...series, episodes: 10 })).toMatchObject({
      ok: true,
      range: { minutes: 450, episodes: 10 },
    });
  });

  it('treats a complete anime batch as a pack', () => {
    const batch = release(20 * gb, { complete: true, absoluteEpisodes: [1, 2] });
    const anime = { mediaType: 'anime', minutes: 24 } as const;
    expect(checkSize(batch, profile, anime)).toEqual({ ok: false, reason: 'unknown_episodes' });
    expect(checkSize(batch, profile, { ...anime, episodes: 26 }).ok).toBe(true);
  });

  it('skips what it can not judge', () => {
    const film = { mediaType: 'film', minutes: 100 } as const;
    expect(checkSize(release(0), profile, film)).toEqual({ ok: true, skipped: 'no_size' });
    expect(checkSize(release(1, { quality: 'CAM' }), profile, film)).toEqual({
      ok: true,
      skipped: 'no_limit',
    });
    expect(checkSize(release(1, {}), { sizeLimits: [] }, film)).toMatchObject({ ok: true });
    const ova = release(1, { special: 'ova' });
    expect(checkSize(ova, profile, { mediaType: 'anime', minutes: 24 })).toEqual({
      ok: true,
      skipped: 'special',
    });
    expect(checkSize(release(1), profile, { mediaType: 'music' })).toEqual({
      ok: true,
      skipped: 'no_runtime',
    });
  });
});

describe('GB and MB per minute', () => {
  it('converts with the runtime, as v1 did', () => {
    expect(mbPerMinuteToGb(100, 120)).toBe(11.7);
    expect(gbToMbPerMinute(11.7, 120)).toBe(99.84);
    expect(sizeLimitInGb({ quality: 'Remux-1080p', minMbPerMinute: 35 }, 120)).toEqual({
      minGb: 4.1,
    });
    expect(
      sizeLimitInGb(
        { quality: 'x', minMbPerMinute: 10, preferredMbPerMinute: 50, maxMbPerMinute: 100 },
        45,
      ),
    ).toEqual({
      minGb: 0.4,
      preferredGb: 2.2,
      maxGb: 4.4,
    });
  });
});
