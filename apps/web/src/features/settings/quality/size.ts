import type { Quality, QualitySizeLimit } from '@arrhub/contracts';

/** The examples each size is shown for, as nobody thinks in MB per minute. */
export const filmMinutes = 120;
export const episodeMinutes = 45;

const megabytesPerGigabyte = 1024;

/** The size of a file this many minutes long, in GB. */
export const toGigabytes = (mbPerMinute: number, minutes: number): number =>
  (mbPerMinute * minutes) / megabytesPerGigabyte;

/** Such as 0.4 GB, 9.4 GB or 70 GB. */
export const formatGigabytes = (gigabytes: number): string => {
  if (gigabytes >= 10) return `${String(Math.round(gigabytes))} GB`;
  return `${(Math.round(gigabytes * 10) / 10).toFixed(1)} GB`;
};

/** The range a file of this length may have, such as 0.6–9.4 GB or 0.6 GB and up. */
export const describeRange = (limit: QualitySizeLimit, minutes: number): string => {
  const low = formatGigabytes(toGigabytes(limit.minMbPerMinute, minutes));
  if (limit.maxMbPerMinute === undefined) return `${low} and up`;
  const high = formatGigabytes(toGigabytes(limit.maxMbPerMinute, minutes));
  return `${low.replace(/ GB$/, '')}–${high}`;
};

/**
 * Where a quality's slider ends. The end itself means no limit. Larger for sharper qualities, and
 * never below what is saved, so opening and saving a profile changes nothing.
 */
export const sliderEnd = (
  quality: Pick<Quality, 'resolution'> | undefined,
  limit: QualitySizeLimit,
): number => {
  const resolution = quality?.resolution ?? 0;
  const base = resolution >= 2160 ? 500 : resolution >= 1080 ? 200 : 100;
  const highest = Math.max(
    limit.minMbPerMinute,
    limit.preferredMbPerMinute ?? 0,
    limit.maxMbPerMinute ?? 0,
  );
  return Math.max(base, Math.ceil((highest * 1.5) / 50) * 50);
};

/** The slider's three thumbs: minimum, preferred and maximum. A missing one sits at the end. */
export const toThumbs = (limit: QualitySizeLimit, end: number): number[] => {
  const max = limit.maxMbPerMinute ?? end;
  return [limit.minMbPerMinute, limit.preferredMbPerMinute ?? max, max];
};

/** Back from the thumbs. The slider keeps them in order, so the limit stays valid. */
export const fromThumbs = (
  quality: string,
  [min = 0, preferred = min, max = preferred]: number[],
  end: number,
): QualitySizeLimit => {
  const limit: QualitySizeLimit = { quality, minMbPerMinute: min };
  // Both must be above 0, and the end of the slider means no limit.
  if (max < end && max > 0) limit.maxMbPerMinute = max;
  if (preferred < end && preferred > 0) limit.preferredMbPerMinute = preferred;
  return limit;
};

/** What a newly allowed quality starts with: any size. */
export const openLimit = (quality: string): QualitySizeLimit => ({ quality, minMbPerMinute: 0 });
