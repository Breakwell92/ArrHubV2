import { GamePlatformSchema } from '@arrhub/contracts';
import type { GamePlatform, GamePlatformInfo } from '@arrhub/contracts';

type Info = Omit<GamePlatformInfo, 'platform'>;
const pc = (name: string): Info => ({ name, folder: name, family: 'pc' });
const nintendo = (name: string): Info => ({ name, folder: name, family: 'nintendo' });
const playstation = (name: string): Info => ({ name, folder: name, family: 'playstation' });
const xbox = (name: string, folder = name): Info => ({ name, folder, family: 'xbox' });
const sega = (name: string): Info => ({ name, folder: name, family: 'sega' });

// ArrHub's own names. A folder name has no character Windows refuses.
const info: Readonly<Record<GamePlatform, Info>> = {
  windows: pc('Windows'),
  macos: pc('macOS'),
  linux: pc('Linux'),
  android: { name: 'Android', folder: 'Android', family: 'mobile' },
  switch: nintendo('Nintendo Switch'),
  switch_2: nintendo('Nintendo Switch 2'),
  wii: nintendo('Wii'),
  wii_u: nintendo('Wii U'),
  gamecube: nintendo('GameCube'),
  n64: nintendo('Nintendo 64'),
  snes: nintendo('Super Nintendo'),
  nes: nintendo('NES'),
  game_boy: nintendo('Game Boy'),
  game_boy_advance: nintendo('Game Boy Advance'),
  nintendo_ds: nintendo('Nintendo DS'),
  nintendo_3ds: nintendo('Nintendo 3DS'),
  ps1: playstation('PlayStation'),
  ps2: playstation('PlayStation 2'),
  ps3: playstation('PlayStation 3'),
  ps4: playstation('PlayStation 4'),
  ps5: playstation('PlayStation 5'),
  psp: playstation('PSP'),
  ps_vita: playstation('PS Vita'),
  xbox: xbox('Xbox'),
  xbox_360: xbox('Xbox 360'),
  xbox_one: xbox('Xbox One'),
  xbox_series: xbox('Xbox Series X|S', 'Xbox Series'),
  dreamcast: sega('Dreamcast'),
  mega_drive: sega('Mega Drive'),
  other: { name: 'Other', folder: 'Other', family: 'other' },
};

/** Every platform ArrHub knows, PCs first, then by maker as the list has them. */
export const gamePlatforms: readonly GamePlatformInfo[] = GamePlatformSchema.options.map(
  (platform) => ({ platform, ...info[platform] }),
);

export const platformInfo = (platform: GamePlatform): GamePlatformInfo => ({
  platform,
  ...info[platform],
});

/** The platform whose folder this is, as `buildGamePath` names them. */
export const platformOfFolder = (folder: string): GamePlatform | undefined =>
  gamePlatforms.find((one) => one.folder.toLowerCase() === folder.toLowerCase())?.platform;
