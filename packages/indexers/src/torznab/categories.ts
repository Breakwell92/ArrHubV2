import {
  GamePlatformSchema,
  type GamePlatform,
  type IndexerCategory,
  type MediaType,
} from '@arrhub/contracts';

// The standard Newznab numbers, as in Prowlarr's NewznabStandardCategory.cs (GPL-3.0).
const computers: readonly GamePlatform[] = ['windows', 'macos', 'linux'];
const consoles = GamePlatformSchema.options.filter(
  (platform) => !computers.includes(platform) && platform !== 'android',
);
const consolePlatforms: Readonly<Record<number, GamePlatform>> = {
  1010: 'nintendo_ds',
  1020: 'psp',
  1030: 'wii',
  1040: 'xbox',
  1050: 'xbox_360',
  1060: 'wii',
  1070: 'xbox_360',
  1080: 'ps3',
  1110: 'nintendo_3ds',
  1120: 'ps_vita',
  1130: 'wii_u',
  1140: 'xbox_one',
  1180: 'ps4',
};
const withCategory = new Set(Object.values(consolePlatforms));

/**
 * What ArrHub uses a category for. A site's own numbers, from 100000, get nothing: Prowlarr and
 * Jackett list the standard ones beside them.
 */
export const describeCategory = (id: number, name: string): IndexerCategory => ({
  id,
  name,
  mediaTypes: mediaTypesOf(id),
  platforms: platformsOf(id),
});

function mediaTypesOf(id: number): MediaType[] {
  if (id === 5070) return ['anime'];
  // 4070 is every Android app. Games have no category of their own, so matching sorts them out.
  if (id === 4050 || id === 4070) return ['game'];
  // Audiobooks.
  if (id === 3030) return [];
  switch (Math.floor(id / 1000)) {
    case 1:
      return ['game'];
    case 2:
      return ['film'];
    case 3:
      return ['music'];
    case 5:
      // General sites often file anime under plain TV.
      return ['series', 'anime'];
    default:
      return [];
  }
}

function platformsOf(id: number): readonly GamePlatform[] {
  if (id === 4050) return computers;
  if (id === 4070) return ['android'];
  if (id < 1000 || id > 1999) return [];
  if (id === 1000) return consoles;
  const platform = consolePlatforms[id];
  // Console/Other is for every console without a category of its own.
  return platform ? [platform] : consoles.filter((console) => !withCategory.has(console));
}
