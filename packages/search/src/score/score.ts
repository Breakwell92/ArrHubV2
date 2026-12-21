// The rule score: points for quality, size, seeders, age and release group reputation, kept apart
// so each release's score can be explained.
import { formatGb } from '../filters/filters.js';
import type { ShortlistRelease, ShortlistTitle } from '../filters/filters.js';
import { checkSize } from '../quality/size.js';
import type { SizeCheck } from '../quality/size.js';

export interface ScoreWeights {
  quality: number;
  size: number;
  seeders: number;
  age: number;
  reputation: number;
}

/** The most points each part can give. They add up to 100. */
export const defaultWeights: ScoreWeights = {
  // The profile's order is the user's own ranking, so it leads.
  quality: 50,
  // Near the preferred size, as Radarr and Sonarr prefer.
  size: 20,
  // A well seeded torrent finishes, and soon.
  seeders: 15,
  // How well the release group labels languages, from the language engine's reputation. Capped at
  // 10, so a trusted group can't outweigh a better quality.
  reputation: 10,
  // Newer is slightly better: fixed encodes and repacks come later. Seeders already cover health.
  age: 5,
};

/** Points per part, each between 0 and its weight. */
export type ScoreParts = ScoreWeights;

export interface RuleScore {
  total: number;
  parts: ScoreParts;
}

export interface ScoreOptions {
  weights?: Partial<ScoreWeights>;
  /** For age. Defaults to the current time. */
  now?: Date;
  /** How far the release group can be trusted, from 0 to 1. Neutral (0.5) when not given. */
  reputation?: (release: ShortlistRelease) => number;
}

const neutral = 0.5;
const dayMs = 24 * 60 * 60 * 1000;
// Age halves the age points every year.
const ageHalfLifeDays = 365;
// Seeders score on a log scale and are full at this many.
const fullSeeders = 100;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const round = (value: number) => Math.round(value * 10) / 10;

/** Where the quality sits in the profile, worst (0) to best (1). */
export const qualityFit = (quality: string | undefined, profile: ShortlistTitle['profile']) => {
  const index = quality === undefined ? -1 : profile.allowedQualities.indexOf(quality);
  if (index < 0) return 0;
  const last = profile.allowedQualities.length - 1;
  return last === 0 ? 1 : index / last;
};

/**
 * 1 at the preferred size, falling to 0 at the minimum and the maximum. With no maximum it falls
 * slowly above the preferred size. Neutral when there is no range to compare with.
 */
export const sizeFit = (size: SizeCheck, sizeBytes: number) => {
  if (!size.ok) return 0;
  if (!('range' in size)) return neutral;
  const { minBytes, preferredBytes, maxBytes } = size.range;
  const target = preferredBytes ?? (maxBytes === undefined ? undefined : (minBytes + maxBytes) / 2);
  if (target === undefined) return neutral;
  if (sizeBytes <= target) {
    return target > minBytes ? clamp((sizeBytes - minBytes) / (target - minBytes)) : 1;
  }
  if (maxBytes === undefined) return clamp(target / sizeBytes);
  return maxBytes > target ? clamp((maxBytes - sizeBytes) / (maxBytes - target)) : 1;
};

export const seedersFit = (seeders: number | undefined) =>
  seeders === undefined ? 0 : clamp(Math.log10(seeders + 1) / Math.log10(fullSeeders + 1));

export const ageInDays = (publishDate: string | undefined, now: Date) =>
  publishDate === undefined
    ? undefined
    : Math.max(0, (now.getTime() - Date.parse(publishDate)) / dayMs);

export const ageFit = (days: number | undefined) =>
  days === undefined ? neutral : 0.5 ** (days / ageHalfLifeDays);

export const scoreRelease = (
  release: ShortlistRelease,
  title: ShortlistTitle,
  options: ScoreOptions = {},
): RuleScore => {
  const weights = { ...defaultWeights, ...options.weights };
  const size = checkSize(release, title.profile, title.runtime);
  const fits: ScoreParts = {
    quality: qualityFit(release.parsed.quality, title.profile),
    size: sizeFit(size, release.sizeBytes),
    seeders: seedersFit(release.seeders),
    age: ageFit(ageInDays(release.publishDate, options.now ?? new Date())),
    reputation: clamp(options.reputation?.(release) ?? neutral),
  };
  const parts: ScoreParts = {
    quality: round(weights.quality * fits.quality),
    size: round(weights.size * fits.size),
    seeders: round(weights.seeders * fits.seeders),
    age: round(weights.age * fits.age),
    reputation: round(weights.reputation * fits.reputation),
  };
  const total = round(parts.quality + parts.size + parts.seeders + parts.age + parts.reputation);
  return { total, parts };
};

/** The score's parts in words, one line each, such as "Quality WEBDL-1080p: 40 of 50". */
export const explainScore = (
  release: ShortlistRelease,
  score: RuleScore,
  options: ScoreOptions = {},
): string[] => {
  const weights = { ...defaultWeights, ...options.weights };
  const { parts } = score;
  const of = (points: number, weight: number) => `${String(points)} of ${String(weight)}`;
  const days = ageInDays(release.publishDate, options.now ?? new Date());
  return [
    `Quality ${release.parsed.quality ?? 'unknown'}: ${of(parts.quality, weights.quality)}`,
    `Size ${formatGb(release.sizeBytes)}: ${of(parts.size, weights.size)}`,
    `Seeders ${String(release.seeders ?? 'unknown')}: ${of(parts.seeders, weights.seeders)}`,
    `Age ${days === undefined ? 'unknown' : `${String(Math.floor(days))} days`}: ${of(parts.age, weights.age)}`,
    `Group ${release.parsed.releaseGroup ?? 'unknown'}: ${of(parts.reputation, weights.reputation)}`,
  ];
};
