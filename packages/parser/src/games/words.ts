// Written for ArrHub. Game release names follow scene and No-Intro habits that Radarr and Sonarr
// don't read, so these words are ArrHub's own.
import type { GamePlatform, GameRegion } from '@arrhub/contracts';

/** A word that tells something, and how sure it is to come after the title. */
export interface WordRule<Value> {
  pattern: RegExp;
  value: Value;
  /** A weak word can be part of a title, so it ends one only before another tag or the end. */
  weak?: boolean;
}

// Around a word: not a letter or digit. Names are read with dots and underscores as spaces.
const word = (body: string, flags = 'iu') =>
  new RegExp(`(?<![\\p{L}\\d])(?:${body})(?![\\p{L}\\d])`, `g${flags}`);

/** Most specific first, so "Xbox 360" is never read as "Xbox". */
export const PLATFORM_WORDS: readonly WordRule<GamePlatform>[] = [
  { pattern: word('ns2|nsw2|switch ?2'), value: 'switch_2' },
  { pattern: word('nsw|nsp|nsz|xci|xcz'), value: 'switch' },
  { pattern: word('(?:nintendo )?switch'), value: 'switch', weak: true },
  { pattern: word('wii ?u|wup'), value: 'wii_u' },
  { pattern: word('wii|wiiware|wbfs'), value: 'wii' },
  { pattern: word('ngc|gcn|game ?cube'), value: 'gamecube' },
  { pattern: word('n64|nintendo 64'), value: 'n64' },
  { pattern: word('snes|sfc|super nintendo|super famicom'), value: 'snes' },
  { pattern: word('nes|famicom'), value: 'nes' },
  { pattern: word('gba|game ?boy advance'), value: 'game_boy_advance' },
  { pattern: word('gbc|game ?boy colou?r'), value: 'game_boy' },
  { pattern: word('gb|game ?boy'), value: 'game_boy', weak: true },
  { pattern: word('3ds|n3ds|cia|nintendo 3ds'), value: 'nintendo_3ds' },
  { pattern: word('nds|nintendo ds'), value: 'nintendo_ds' },
  { pattern: word('ps5|playstation ?5|ppsa\\d{5}'), value: 'ps5' },
  { pattern: word('ps4|playstation ?4|cusa\\d{5}'), value: 'ps4' },
  { pattern: word('ps3|playstation ?3|bl[eujak]s\\d{5}|np[eujh][ab]\\d{5}'), value: 'ps3' },
  { pattern: word('ps2|playstation ?2|sl[eupk][sm][ -]?\\d{5}'), value: 'ps2' },
  { pattern: word('ps1|psx|psone|playstation ?1'), value: 'ps1' },
  { pattern: word('ps ?vita|psv|vpk'), value: 'ps_vita' },
  { pattern: word('psp|cso'), value: 'psp' },
  { pattern: word('xbox ?series(?: ?x(?: ?[|/]? ?s)?)?|xsx|xbsx'), value: 'xbox_series' },
  { pattern: word('xbox ?one|xb1|xbone'), value: 'xbox_one' },
  { pattern: word('xbox ?360|x360|xb360'), value: 'xbox_360' },
  { pattern: word('xbox'), value: 'xbox', weak: true },
  { pattern: word('dreamcast'), value: 'dreamcast' },
  // Capitals only: "dc" is too common.
  { pattern: word('DC', 'u'), value: 'dreamcast', weak: true },
  { pattern: word('mega ?drive|smd|sega genesis'), value: 'mega_drive' },
  { pattern: word('win(?:32|64)|windows'), value: 'windows' },
  { pattern: word('pc'), value: 'windows', weak: true },
  { pattern: word('mac ?os ?x?|osx'), value: 'macos' },
  { pattern: word('mac'), value: 'macos', weak: true },
  { pattern: word('linux'), value: 'linux' },
  { pattern: word('x?apk'), value: 'android' },
  { pattern: word('android'), value: 'android', weak: true },
];

/** Regions as scene and No-Intro names write them. Words in a title are weak. */
export const REGION_WORDS: readonly WordRule<GameRegion>[] = [
  { pattern: word('eur|pal|eu'), value: 'europe' },
  {
    pattern: word('europe|uk|germany|france|spain|italy|netherlands|sweden|scandinavia'),
    value: 'europe',
    weak: true,
  },
  { pattern: word('usa|ntsc(?:-?u)?'), value: 'north_america' },
  { pattern: word('us|america|canada'), value: 'north_america', weak: true },
  { pattern: word('jpn|jap|ntsc-?j'), value: 'japan' },
  { pattern: word('japan'), value: 'japan', weak: true },
  { pattern: word('kor'), value: 'korea' },
  { pattern: word('korea'), value: 'korea', weak: true },
  { pattern: word('chn'), value: 'china' },
  { pattern: word('china|taiwan|hong kong'), value: 'china', weak: true },
  { pattern: word('asia'), value: 'asia', weak: true },
  { pattern: word('aus'), value: 'australia' },
  { pattern: word('australia'), value: 'australia', weak: true },
  { pattern: word('new zealand'), value: 'new_zealand', weak: true },
  { pattern: word('bra'), value: 'brazil' },
  { pattern: word('brazil'), value: 'brazil', weak: true },
  { pattern: word('region ?free'), value: 'worldwide' },
  { pattern: word('world(?:wide)?'), value: 'worldwide', weak: true },
];

/** A file's extension, for a name that is a ROM or image. */
export const EXTENSION_PLATFORMS: Readonly<Record<string, GamePlatform>> = {
  nsp: 'switch',
  nsz: 'switch',
  xci: 'switch',
  xcz: 'switch',
  sfc: 'snes',
  smc: 'snes',
  nes: 'nes',
  gba: 'game_boy_advance',
  gb: 'game_boy',
  gbc: 'game_boy',
  nds: 'nintendo_ds',
  '3ds': 'nintendo_3ds',
  cia: 'nintendo_3ds',
  n64: 'n64',
  z64: 'n64',
  v64: 'n64',
  wbfs: 'wii',
  wua: 'wii_u',
  wux: 'wii_u',
  md: 'mega_drive',
  gen: 'mega_drive',
  smd: 'mega_drive',
  gdi: 'dreamcast',
  cdi: 'dreamcast',
  vpk: 'ps_vita',
  cso: 'psp',
  apk: 'android',
  xapk: 'android',
};

/** How a game is packed, as written in names and extensions. */
export const FORMAT =
  /(?<![\p{L}\d])(nsp|nsz|xci|xcz|iso|chd|rvz|wbfs|wua|pkg|cso|vpk|cia|bin|cue|gdi|cdi|x?apk)(?![\p{L}\d])/giu;

// Groups whose name says the platform, for a name that says none. Scene groups for PC games and
// repackers put no platform in their names.
export const GROUP_PLATFORMS: Readonly<Record<string, GamePlatform>> =
  Object.fromEntries<GamePlatform>([
    ...[
      'codex',
      'plaza',
      'skidrow',
      'reloaded',
      'rune',
      'tenoke',
      'flt',
      'doge',
      'razor1911',
      'hoodlum',
      'darksiders',
      'empress',
      'cpy',
      'prophet',
      'simplex',
      'tinyiso',
      'gog',
      'elamigos',
      'dodi',
      'fitgirl',
      'fitgirl repack',
      'kaos',
      'chronos',
      'p2p',
    ].map((group): [string, GamePlatform] => [group, 'windows']),
    ...['venom', 'bigbluebox', 'suxxors', 'lakaiser', 'ghost', 'nut'].map(
      (group): [string, GamePlatform] => [group, 'switch'],
    ),
  ]);

/** Words that end a title wherever they are. */
export const TAG = word(
  'v\\d+(?:\\.\\d+){0,4}[a-z]?|build ?\\d{3,}|rev ?\\d+|multi(?:\\d{1,2})?|dlcs?|season pass|unlocker|proper|repack|readnfo|internal|retail|cracked|crack(?:fix)?|incl|eshop|vc',
);

/** Words that end a title only before another tag or the end. */
export const WEAK_TAG = word('update|patch|upd|addon|add-on|expansion|goty|deluxe|demo');

/** Languages as whole words, which can also be part of a title. */
export const LANGUAGE_WORD = word(
  'english|german|french|spanish|italian|japanese|russian|polish|portuguese|dutch|korean|chinese|eng|ger|fre|fra|spa|ita|rus|pol',
);

export const VERSION = word('v(\\d+(?:\\.\\d+){0,4}[a-z]?)|build ?(\\d{3,})|(rev ?\\d+)');
export const UPDATE = word('update|patch|upd');
export const DLC = word('dlcs?|season pass|unlocker|addon|add-on|expansion pass');
// What comes before an update or DLC that the release also has the game.
export const INCLUDED = /(?:incl(?:uding|\.)?|with|\+|and|all|w)\s*$/i;
export const MULTI = word('multi(?:\\d{1,2})?');
// No-Intro's list of languages, such as (En,Fr,De).
export const LANGUAGE_LIST = /\(((?:[A-Z][a-z](?:-[A-Z][a-z]+)?,)+[A-Z][a-z](?:-[A-Z][a-z]+)?)\)/g;
export const PROPER = word('proper');
export const REPACK = word('repack');
