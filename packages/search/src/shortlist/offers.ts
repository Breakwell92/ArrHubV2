// When nothing meets the requirements: the nearest releases that would, if the size limit or the
// quality gave a little. Language, the blocklist and seeders are never relaxed.
import type { QualitySizeLimit, ShortlistEntry } from '@arrhub/contracts';
import { checkRelease, formatGb } from '../filters/filters.js';
import type { ShortlistRelease, ShortlistTitle } from '../filters/filters.js';
import { defaultSizeLimit } from '../quality/defaults.js';
import { videoQualities } from '../quality/qualities.js';
import { scoreRelease } from '../score/score.js';
import { byScore, toEntry, uniqueReleases } from './shortlist.js';
import type { Scored, ShortlistOptions } from './shortlist.js';

export type Offer =
  /** The nearest release over the size limit, at a quality the profile allows. */
  | { kind: 'over_size'; entry: ShortlistEntry; overBytes: number; maxBytes: number }
  /** The best release one tier below the profile's lowest quality, within size. */
  | { kind: 'lower_quality'; entry: ShortlistEntry; quality: string };

// Quality tiers by resolution: other (CAM, DVD and the like), SD, 720p, 1080p, 2160p. A remux sits
// in its resolution's tier.
const tierOfResolution = (resolution: number | undefined) => {
  if (resolution === undefined) return 0;
  if (resolution >= 2160) return 4;
  if (resolution >= 1080) return 3;
  if (resolution >= 720) return 2;
  return 1;
};

// Music has no tiers, so a profile of it is never offered a lower quality.
const tiers = new Map(
  videoQualities.map(({ name, resolution }) => [name, tierOfResolution(resolution)]),
);

export const qualityTier = (quality: string | undefined): number | undefined =>
  quality === undefined ? undefined : tiers.get(quality);

const overSizeOffer = (
  releases: readonly ShortlistRelease[],
  title: ShortlistTitle,
  options: ShortlistOptions,
): Offer | undefined => {
  const over = releases.flatMap((release) => {
    const check = checkRelease(release, title, options);
    const [failure, ...others] = check.failures;
    if (failure?.code !== 'too_big' || others.length > 0) return [];
    if (check.size.ok || !('range' in check.size)) return [];
    const { maxBytes } = check.size.range;
    if (maxBytes === undefined) return [];
    const scored = { release, check, score: scoreRelease(release, title, options) };
    return [{ scored, maxBytes, ratio: release.sizeBytes / maxBytes }];
  });
  // The least over its limit, as a share of it; then the best score.
  const [nearest] = over.sort((a, b) => a.ratio - b.ratio || byScore(a.scored, b.scored));
  if (!nearest) return undefined;
  const overBytes = nearest.scored.release.sizeBytes - nearest.maxBytes;
  const reason = `${formatGb(overBytes)} over the ${formatGb(nearest.maxBytes)} size limit`;
  return {
    kind: 'over_size',
    entry: toEntry(nearest.scored, options, [reason]),
    overBytes,
    maxBytes: nearest.maxBytes,
  };
};

const lowerQualityOffer = (
  releases: readonly ShortlistRelease[],
  title: ShortlistTitle,
  options: ShortlistOptions,
): Offer | undefined => {
  const { profile, runtime } = title;
  const allowedTiers = profile.allowedQualities.flatMap((quality) => qualityTier(quality) ?? []);
  if (allowedTiers.length === 0) return undefined;
  const below = Math.min(...allowedTiers) - 1;
  if (below < 0) return undefined;

  // The profile widened by the tier below, worst to best, with Radarr's or Sonarr's size limits.
  const added = videoQualities
    .filter(({ name }) => tiers.get(name) === below)
    .map(({ name }) => name);
  const limits = added.flatMap((quality): QualitySizeLimit[] => {
    const limit = defaultSizeLimit(runtime.mediaType, quality);
    return limit ? [limit] : [];
  });
  const widened: ShortlistTitle = {
    ...title,
    profile: {
      allowedQualities: [...added, ...profile.allowedQualities],
      sizeLimits: [...profile.sizeLimits, ...limits],
    },
  };

  const candidates = releases.flatMap((release): Scored[] => {
    if (qualityTier(release.parsed.quality) !== below) return [];
    const check = checkRelease(release, widened, options);
    if (check.failures.length > 0) return [];
    return [{ release, check, score: scoreRelease(release, widened, options) }];
  });
  const [best] = candidates.sort(byScore);
  const quality = best?.release.parsed.quality;
  if (!best || quality === undefined) return undefined;
  const reason = `${quality} is one tier below what the profile allows`;
  // Checked against the profile itself, so it shows as not meeting the requirements.
  const check = { ...best.check, failures: checkRelease(best.release, title, options).failures };
  return { kind: 'lower_quality', entry: toEntry({ ...best, check }, options, [reason]), quality };
};

/**
 * For when the shortlist is empty: up to two offers, the nearest release over the size limit and
 * the best release one quality tier lower. Each entry has `meetsRequirements: false`.
 */
export const nearestOffers = (
  releases: readonly ShortlistRelease[],
  title: ShortlistTitle,
  options: ShortlistOptions = {},
): Offer[] => {
  const unique = uniqueReleases(releases);
  return [overSizeOffer(unique, title, options), lowerQualityOffer(unique, title, options)].filter(
    (offer) => offer !== undefined,
  );
};
