// v1 desktop's size sliders: one per resolution tier, not one per quality. Remux has its own
// tier, because a remux is often several times the size of an encode.
import type { QualityProfile, QualitySizeLimit } from '@arrhub/contracts';

export const sizeTiers = [
  { key: 'other', label: 'SD and other (CAM, TS, DVD)' },
  { key: 'sd', label: 'SD' },
  { key: '720p', label: '720p' },
  { key: '1080p', label: '1080p' },
  { key: 'remux-1080p', label: 'Remux (1080p)' },
  { key: '2160p', label: '4K (2160p)' },
  { key: 'remux-2160p', label: 'Remux (4K)' },
] as const;

export type SizeTier = (typeof sizeTiers)[number]['key'];

export const sizeTierOf = (quality: string): SizeTier => {
  const resolution = /(2160|1080|720|576|480)p/i.exec(quality)?.[1];
  if (/remux/i.test(quality)) return resolution === '2160' ? 'remux-2160p' : 'remux-1080p';
  if (resolution === '480' || resolution === '576') return 'sd';
  if (resolution === undefined) return 'other';
  return `${resolution}p` as SizeTier;
};

/**
 * Gives every allowed quality in a tier the same limit, or clears them with undefined, as v1's
 * slider did. Returns the profile's new size limits.
 */
export const setTierLimit = (
  profile: Pick<QualityProfile, 'allowedQualities' | 'sizeLimits'>,
  tier: SizeTier,
  limit: Omit<QualitySizeLimit, 'quality'> | undefined,
): QualitySizeLimit[] => {
  const inTier = (quality: string) => sizeTierOf(quality) === tier;
  const kept = profile.sizeLimits.filter(({ quality }) => !inTier(quality));
  if (!limit) return kept;
  const added = profile.allowedQualities.filter(inTier).map((quality) => ({ quality, ...limit }));
  // In the profile's order, worst to best.
  const order = profile.allowedQualities;
  return [...kept, ...added].sort((a, b) => order.indexOf(a.quality) - order.indexOf(b.quality));
};
