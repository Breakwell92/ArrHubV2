// Ported from Radarr and Sonarr, copyright their contributors, GPL-3.0:
// - Sizes: DefaultQualityDefinitions in src/NzbDrone.Core/Qualities/Quality.cs.
// - Profiles: Handle(ApplicationStartedEvent) in
//   src/NzbDrone.Core/Profiles/Qualities/QualityProfileService.cs.
// Radarr at commit 20851c9, Sonarr at commit f8e9c8e, both on develop in December 2026.
import type { MediaType, QualityProfile, QualitySizeLimit } from '@arrhub/contracts';
import { musicQualities } from '@arrhub/parser';

export type NewQualityProfile = Omit<QualityProfile, 'id' | 'createdAt' | 'updatedAt'>;

// [min, preferred, max] in MB per minute. Undefined is no limit.
type Sizes = readonly [number, number | undefined, number | undefined];

const limited: Sizes = [0, 95, 100];
const unlimited: Sizes = [0, undefined, undefined];

// Radarr. Its own order, worst to best.
const filmSizes: Record<string, Sizes> = {
  WORKPRINT: limited,
  CAM: limited,
  TELESYNC: limited,
  TELECINE: limited,
  REGIONAL: limited,
  DVDSCR: limited,
  SDTV: limited,
  DVD: limited,
  'DVD-R': limited,
  'WEBDL-480p': limited,
  'WEBRip-480p': limited,
  'Bluray-480p': limited,
  'Bluray-576p': limited,
  'HDTV-720p': limited,
  'WEBDL-720p': limited,
  'WEBRip-720p': limited,
  'Bluray-720p': limited,
  'HDTV-1080p': limited,
  'WEBDL-1080p': limited,
  'WEBRip-1080p': limited,
  'Bluray-1080p': unlimited,
  'Remux-1080p': unlimited,
  'HDTV-2160p': unlimited,
  'WEBDL-2160p': unlimited,
  'WEBRip-2160p': unlimited,
  'Bluray-2160p': unlimited,
  'Remux-2160p': unlimited,
  'BR-DISK': unlimited,
  'Raw-HD': unlimited,
};

// Sonarr. Its own order, worst to best, which puts Raw-HD and HDTV-1080p below WEB 720p.
// Sonarr's "Bluray-1080p Remux" is Remux-1080p here.
const seriesSizes: Record<string, Sizes> = {
  SDTV: [2, 95, 100],
  'WEBRip-480p': [2, 95, 100],
  'WEBDL-480p': [2, 95, 100],
  DVD: [2, 95, 100],
  'Bluray-480p': [2, 95, 100],
  'Bluray-576p': [2, 95, 100],
  'HDTV-720p': [3, 95, 125],
  'HDTV-1080p': [4, 95, 125],
  'Raw-HD': [4, 95, undefined],
  'WEBRip-720p': [3, 95, 130],
  'WEBDL-720p': [3, 95, 130],
  'Bluray-720p': [4, 95, 130],
  'WEBRip-1080p': [4, 95, 130],
  'WEBDL-1080p': [4, 95, 130],
  'Bluray-1080p': [4, 95, 155],
  'Remux-1080p': [35, 95, undefined],
  'HDTV-2160p': [35, 95, 199.9],
  'WEBRip-2160p': [35, 95, undefined],
  'WEBDL-2160p': [35, 95, undefined],
  'Bluray-2160p': [35, 95, undefined],
  'Remux-2160p': [35, 95, undefined],
};

// Name, cutoff, and what it allows.
type Template = readonly [name: string, cutoff: string, allowed: readonly string[]];

const filmProfiles: Template[] = [
  [
    'Any',
    'Bluray-480p',
    [
      'WORKPRINT',
      'CAM',
      'TELESYNC',
      'TELECINE',
      'DVDSCR',
      'REGIONAL',
      'SDTV',
      'DVD',
      'DVD-R',
      'HDTV-720p',
      'HDTV-1080p',
      'HDTV-2160p',
      'WEBDL-480p',
      'WEBRip-480p',
      'WEBDL-720p',
      'WEBRip-720p',
      'WEBDL-1080p',
      'WEBRip-1080p',
      'WEBDL-2160p',
      'WEBRip-2160p',
      'Bluray-480p',
      'Bluray-576p',
      'Bluray-720p',
      'Bluray-1080p',
      'Bluray-2160p',
      'Remux-1080p',
      'Remux-2160p',
      'BR-DISK',
    ],
  ],
  [
    'SD',
    'Bluray-480p',
    [
      'WORKPRINT',
      'CAM',
      'TELESYNC',
      'TELECINE',
      'DVDSCR',
      'REGIONAL',
      'SDTV',
      'DVD',
      'WEBDL-480p',
      'WEBRip-480p',
      'Bluray-480p',
    ],
  ],
  ['HD-720p', 'Bluray-720p', ['HDTV-720p', 'WEBDL-720p', 'WEBRip-720p', 'Bluray-720p']],
  [
    'HD-1080p',
    'Bluray-1080p',
    ['HDTV-1080p', 'WEBDL-1080p', 'WEBRip-1080p', 'Bluray-1080p', 'Remux-1080p'],
  ],
  [
    'Ultra-HD',
    'Remux-2160p',
    ['HDTV-2160p', 'WEBDL-2160p', 'WEBRip-2160p', 'Bluray-2160p', 'Remux-2160p'],
  ],
  [
    'HD - 720p/1080p',
    'Bluray-720p',
    [
      'HDTV-720p',
      'HDTV-1080p',
      'WEBDL-720p',
      'WEBRip-720p',
      'WEBDL-1080p',
      'WEBRip-1080p',
      'Bluray-720p',
      'Bluray-1080p',
      'Remux-1080p',
    ],
  ],
];

const seriesProfiles: Template[] = [
  [
    'Any',
    'SDTV',
    [
      'SDTV',
      'WEBRip-480p',
      'WEBDL-480p',
      'DVD',
      'Bluray-480p',
      'Bluray-576p',
      'HDTV-720p',
      'HDTV-1080p',
      'WEBRip-720p',
      'WEBDL-720p',
      'WEBRip-1080p',
      'WEBDL-1080p',
      'Bluray-720p',
      'Bluray-1080p',
    ],
  ],
  ['SD', 'SDTV', ['SDTV', 'WEBRip-480p', 'WEBDL-480p', 'DVD', 'Bluray-480p', 'Bluray-576p']],
  ['HD-720p', 'HDTV-720p', ['HDTV-720p', 'WEBRip-720p', 'WEBDL-720p', 'Bluray-720p']],
  ['HD-1080p', 'HDTV-1080p', ['HDTV-1080p', 'WEBRip-1080p', 'WEBDL-1080p', 'Bluray-1080p']],
  ['Ultra-HD', 'HDTV-2160p', ['HDTV-2160p', 'WEBRip-2160p', 'WEBDL-2160p', 'Bluray-2160p']],
  [
    'HD - 720p/1080p',
    'HDTV-720p',
    [
      'HDTV-720p',
      'HDTV-1080p',
      'WEBRip-720p',
      'WEBDL-720p',
      'WEBRip-1080p',
      'WEBDL-1080p',
      'Bluray-720p',
      'Bluray-1080p',
    ],
  ],
];

// Music has no runtime, so its sizes are never checked. Its own order, worst to best.
const musicSizes: Record<string, Sizes> = Object.fromEntries(
  musicQualities.toSorted((a, b) => a.order - b.order).map(({ name }) => [name, unlimited]),
);
const lossless = musicQualities.filter((quality) => quality.lossless).map(({ name }) => name);

// Like Lidarr's: anything, lossless only, and good lossy encodes. Any comes first: it is the
// default, so a release is found whatever an indexer has.
const musicProfiles: Template[] = [
  ['Any', 'FLAC', Object.keys(musicSizes)],
  ['Lossless', 'FLAC', lossless],
  ['Standard', 'MP3-320', ['MP3-V2', 'MP3-256', 'AAC-256', 'MP3-V0', 'MP3-320', 'AAC-320']],
];

// Anime takes Sonarr's, which has no defaults of its own for it.
const defaults: Partial<
  Record<
    MediaType,
    { label: string; sizes: Record<string, Sizes>; profiles: Template[]; fallback: string }
  >
> = {
  film: { label: 'Films', sizes: filmSizes, profiles: filmProfiles, fallback: 'HD-1080p' },
  series: { label: 'Series', sizes: seriesSizes, profiles: seriesProfiles, fallback: 'HD-1080p' },
  anime: { label: 'Anime', sizes: seriesSizes, profiles: seriesProfiles, fallback: 'HD-1080p' },
  music: { label: 'Music', sizes: musicSizes, profiles: musicProfiles, fallback: 'Any' },
};

const limitOf = (quality: string, [min, preferred, max]: Sizes): QualitySizeLimit => ({
  quality,
  minMbPerMinute: min,
  ...(preferred !== undefined && { preferredMbPerMinute: preferred }),
  ...(max !== undefined && { maxMbPerMinute: max }),
});

/** Radarr's or Sonarr's size limit for a quality, in MB per minute. Undefined for music and games. */
export const defaultSizeLimit = (
  mediaType: MediaType,
  quality: string,
): QualitySizeLimit | undefined => {
  const sizes = defaults[mediaType]?.sizes[quality];
  return sizes && limitOf(quality, sizes);
};

/**
 * Radarr's default profiles for films, Sonarr's for series and anime, with their sizes, and
 * Lidarr-like ones for music. The name starts with the kind, such as "Films HD-1080p". Upgrades are
 * off, as there.
 */
export const defaultProfiles = (mediaType: MediaType): NewQualityProfile[] => {
  const kind = defaults[mediaType];
  if (!kind) return [];
  // Allowed qualities in the order of that app, worst to best.
  const order = Object.keys(kind.sizes);
  return kind.profiles.map(([name, cutoff, allowed]) => {
    const allowedQualities = order.filter((quality) => allowed.includes(quality));
    return {
      name: `${kind.label} ${name}`,
      mediaType,
      allowedQualities,
      sizeLimits: allowedQualities.map((quality) =>
        limitOf(quality, kind.sizes[quality] ?? unlimited),
      ),
      upgradeUntilQuality: cutoff,
      allowUpgrades: false,
    };
  });
};

/**
 * The built-in profile a new title of this type gets when no default is saved: HD-1080p, or Any
 * for music.
 */
export const defaultProfileName = (mediaType: MediaType): string | undefined => {
  const kind = defaults[mediaType];
  return kind && `${kind.label} ${kind.fallback}`;
};
