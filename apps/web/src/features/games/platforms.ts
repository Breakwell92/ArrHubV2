import type { GamePlatform, TitleStatus, WantedGamePlatform } from '@arrhub/contracts';
import { GamePlatformSchema } from '@arrhub/contracts';

export type PlatformFamily =
  'pc' | 'mobile' | 'nintendo' | 'playstation' | 'xbox' | 'sega' | 'other';

/**
 * Each platform's name, as ArrHub's games module names them, a short one for a badge on a cover,
 * and its maker. The server's `games.categories` gives the names too, but a cover needs them at once.
 */
export const platformNames: Record<
  GamePlatform,
  { name: string; short: string; family: PlatformFamily }
> = {
  windows: { name: 'Windows', short: 'PC', family: 'pc' },
  macos: { name: 'macOS', short: 'Mac', family: 'pc' },
  linux: { name: 'Linux', short: 'Linux', family: 'pc' },
  android: { name: 'Android', short: 'Android', family: 'mobile' },
  switch: { name: 'Nintendo Switch', short: 'Switch', family: 'nintendo' },
  switch_2: { name: 'Nintendo Switch 2', short: 'Switch 2', family: 'nintendo' },
  wii: { name: 'Wii', short: 'Wii', family: 'nintendo' },
  wii_u: { name: 'Wii U', short: 'Wii U', family: 'nintendo' },
  gamecube: { name: 'GameCube', short: 'GC', family: 'nintendo' },
  n64: { name: 'Nintendo 64', short: 'N64', family: 'nintendo' },
  snes: { name: 'Super Nintendo', short: 'SNES', family: 'nintendo' },
  nes: { name: 'NES', short: 'NES', family: 'nintendo' },
  game_boy: { name: 'Game Boy', short: 'GB', family: 'nintendo' },
  game_boy_advance: { name: 'Game Boy Advance', short: 'GBA', family: 'nintendo' },
  nintendo_ds: { name: 'Nintendo DS', short: 'DS', family: 'nintendo' },
  nintendo_3ds: { name: 'Nintendo 3DS', short: '3DS', family: 'nintendo' },
  ps1: { name: 'PlayStation', short: 'PS1', family: 'playstation' },
  ps2: { name: 'PlayStation 2', short: 'PS2', family: 'playstation' },
  ps3: { name: 'PlayStation 3', short: 'PS3', family: 'playstation' },
  ps4: { name: 'PlayStation 4', short: 'PS4', family: 'playstation' },
  ps5: { name: 'PlayStation 5', short: 'PS5', family: 'playstation' },
  psp: { name: 'PSP', short: 'PSP', family: 'playstation' },
  ps_vita: { name: 'PS Vita', short: 'Vita', family: 'playstation' },
  xbox: { name: 'Xbox', short: 'Xbox', family: 'xbox' },
  xbox_360: { name: 'Xbox 360', short: 'X360', family: 'xbox' },
  xbox_one: { name: 'Xbox One', short: 'XB1', family: 'xbox' },
  xbox_series: { name: 'Xbox Series X|S', short: 'XSX', family: 'xbox' },
  dreamcast: { name: 'Dreamcast', short: 'DC', family: 'sega' },
  mega_drive: { name: 'Mega Drive', short: 'MD', family: 'sega' },
  other: { name: 'Other', short: 'Other', family: 'other' },
};

export const allPlatforms: readonly GamePlatform[] = GamePlatformSchema.options;

const familyNames: Record<PlatformFamily, string> = {
  pc: 'Computers',
  mobile: 'Phones and tablets',
  nintendo: 'Nintendo',
  playstation: 'PlayStation',
  xbox: 'Xbox',
  sega: 'Sega',
  other: 'Other',
};

/** The platforms by maker, for choosing among them. */
export const platformFamilies = (Object.keys(familyNames) as PlatformFamily[]).map((family) => ({
  family,
  name: familyNames[family],
  platforms: allPlatforms.filter((platform) => platformNames[platform].family === family),
}));

export const platformName = (platform: GamePlatform): string => platformNames[platform].name;

/** What a badge says beside a platform's name, for screen readers and tooltips. */
export const platformStatusLabels: Record<TitleStatus, string> = {
  downloaded: 'Downloaded',
  wanted: 'Wanted',
  missing: 'Not monitored',
};

/** The platforms to choose from first when searching: those still wanted, then the others. */
export const searchOrder = (platforms: readonly WantedGamePlatform[]): WantedGamePlatform[] => {
  const rank = { wanted: 0, missing: 1, downloaded: 2 } as const;
  return [...platforms].sort((a, b) => rank[a.status] - rank[b.status]);
};

/**
 * The platforms after one is added, monitored, or removed, in the shape `games.setPlatforms`
 * takes. The order is kept.
 */
export const withPlatform = (
  platforms: readonly WantedGamePlatform[],
  change:
    | { add: GamePlatform }
    | { remove: GamePlatform }
    | { platform: GamePlatform; monitored: boolean },
): { platform: GamePlatform; monitored: boolean }[] => {
  const current = platforms.map(({ platform, monitored }) => ({ platform, monitored }));
  if ('add' in change) {
    return current.some(({ platform }) => platform === change.add)
      ? current
      : [...current, { platform: change.add, monitored: true }];
  }
  if ('remove' in change) return current.filter(({ platform }) => platform !== change.remove);
  return current.map((entry) =>
    entry.platform === change.platform ? { ...entry, monitored: change.monitored } : entry,
  );
};
