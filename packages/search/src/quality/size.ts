// The rules follow AcceptableSizeSpecification.cs in Radarr and Sonarr
// (src/NzbDrone.Core/DecisionEngine/Specifications). Copyright their contributors, GPL-3.0.
import type {
  MediaType,
  ParsedRelease,
  QualityProfile,
  QualitySizeLimit,
  Release,
} from '@arrhub/contracts';

// As in Radarr, Sonarr and v1: a MB is 1024 × 1024 bytes, and a GB 1024 MB.
const bytesPerMb = 1024 * 1024;
const mbPerGb = 1024;

// Used when a title has no runtime yet. Radarr's median film and Sonarr's new show, and a typical
// anime episode.
const fallbackMinutes: Partial<Record<MediaType, number>> = { film: 110, series: 45, anime: 24 };

export interface SizeRelease {
  sizeBytes: Release['sizeBytes'];
  parsed: Pick<
    ParsedRelease,
    'quality' | 'seasons' | 'episodes' | 'absoluteEpisodes' | 'complete' | 'special'
  >;
}

export interface Runtime {
  mediaType: MediaType;
  /** A film's runtime, or one episode's. */
  minutes?: number | undefined;
  /** How many episodes the release holds. A season pack needs it, because its name doesn't say. */
  episodes?: number | undefined;
}

/** A size limit as GB for one runtime. */
export interface SizeLimitGb {
  minGb: number;
  preferredGb?: number;
  maxGb?: number;
}

export interface SizeRange {
  minutes: number;
  episodes: number;
  /** The runtime was a guess, because the title has none yet. */
  estimated: boolean;
  minBytes: number;
  preferredBytes?: number;
  maxBytes?: number;
}

export type SizeCheck =
  | { ok: true; range: SizeRange }
  | { ok: false; reason: 'too_small' | 'too_large'; range: SizeRange }
  // A season pack with no episode count: it can't be checked, so it is refused, as in Sonarr.
  | { ok: false; reason: 'unknown_episodes' }
  // Nothing to check: the indexer gave no size, the quality has no limit, an anime special or film
  // (as Sonarr skips specials), or music and games, which have no runtime.
  | { ok: true; skipped: 'no_size' | 'no_limit' | 'special' | 'no_runtime' };

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** MB per minute as GB for a runtime, to one decimal place as v1's sliders showed it. */
export const mbPerMinuteToGb = (mbPerMinute: number, minutes: number): number =>
  round((mbPerMinute * minutes) / mbPerGb, 1);

/** GB for a runtime as MB per minute, to two decimal places as v1 saved it. */
export const gbToMbPerMinute = (gb: number, minutes: number): number =>
  round((gb * mbPerGb) / minutes, 2);

export const sizeLimitInGb = (limit: QualitySizeLimit, minutes: number): SizeLimitGb => ({
  minGb: mbPerMinuteToGb(limit.minMbPerMinute, minutes),
  ...(limit.preferredMbPerMinute !== undefined && {
    preferredGb: mbPerMinuteToGb(limit.preferredMbPerMinute, minutes),
  }),
  ...(limit.maxMbPerMinute !== undefined && {
    maxGb: mbPerMinuteToGb(limit.maxMbPerMinute, minutes),
  }),
});

/** How many episodes the name says the release holds, or undefined for a pack. */
const episodesInName = ({ parsed }: SizeRelease, mediaType: MediaType) => {
  if (mediaType === 'film') return 1;
  if (parsed.complete) return undefined;
  const count = Math.max(parsed.episodes.length, parsed.absoluteEpisodes.length);
  return count > 0 ? count : undefined;
};

/**
 * Whether a release's size fits its quality's limit in the profile. The limit is per minute, so
 * it is multiplied by the runtime of everything in the release: a season pack of ten episodes may
 * be ten times the size of one.
 */
export const checkSize = (
  release: SizeRelease,
  profile: Pick<QualityProfile, 'sizeLimits'>,
  runtime: Runtime,
): SizeCheck => {
  const { quality, special } = release.parsed;
  if (release.sizeBytes === 0) return { ok: true, skipped: 'no_size' };
  if (special !== undefined) return { ok: true, skipped: 'special' };
  const limit = profile.sizeLimits.find((item) => item.quality === quality);
  if (!limit) return { ok: true, skipped: 'no_limit' };

  const given = runtime.minutes !== undefined && runtime.minutes > 0 ? runtime.minutes : undefined;
  const perEpisode = given ?? fallbackMinutes[runtime.mediaType];
  if (perEpisode === undefined) return { ok: true, skipped: 'no_runtime' };
  const episodes = runtime.episodes ?? episodesInName(release, runtime.mediaType);
  if (episodes === undefined || episodes < 1) return { ok: false, reason: 'unknown_episodes' };

  const minutes = perEpisode * episodes;
  const bytes = (mbPerMinute: number) => Math.round(mbPerMinute * bytesPerMb * minutes);
  const range: SizeRange = {
    minutes,
    episodes,
    estimated: given === undefined,
    minBytes: bytes(limit.minMbPerMinute),
    ...(limit.preferredMbPerMinute !== undefined && {
      preferredBytes: bytes(limit.preferredMbPerMinute),
    }),
    ...(limit.maxMbPerMinute !== undefined && { maxBytes: bytes(limit.maxMbPerMinute) }),
  };
  if (release.sizeBytes < range.minBytes) return { ok: false, reason: 'too_small', range };
  if (range.maxBytes !== undefined && release.sizeBytes > range.maxBytes) {
    return { ok: false, reason: 'too_large', range };
  }
  return { ok: true, range };
};
