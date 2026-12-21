import { MetadataTitleSchema } from '@arrhub/contracts';
import type { GamePlatform, MetadataTitle } from '@arrhub/contracts';
import type { IgdbGameAnswer, IgdbPlatformAnswer, IgdbReleaseDateAnswer } from './schemas.js';

/** Where IGDB's images are. Tests give a fake's. */
export const defaultImageUrl = 'https://images.igdb.com/igdb/image/upload/';
/** 264 by 374 pixels. */
const coverSize = 't_cover_big';

/**
 * IGDB's platform ids for the platforms ArrHub knows. Every other platform is `other`. From IGDB's
 * platform list: check these against a live key. PC is IGDB's name for Windows.
 */
const platformIds: Readonly<Record<number, GamePlatform>> = {
  6: 'windows',
  14: 'macos',
  3: 'linux',
  130: 'switch',
  508: 'switch_2',
  5: 'wii',
  41: 'wii_u',
  21: 'gamecube',
  4: 'n64',
  19: 'snes',
  18: 'nes',
  33: 'game_boy',
  // Game Boy Color is a Game Boy to ArrHub.
  22: 'game_boy',
  24: 'game_boy_advance',
  20: 'nintendo_ds',
  37: 'nintendo_3ds',
  7: 'ps1',
  8: 'ps2',
  9: 'ps3',
  48: 'ps4',
  167: 'ps5',
  38: 'psp',
  46: 'ps_vita',
  11: 'xbox',
  12: 'xbox_360',
  49: 'xbox_one',
  169: 'xbox_series',
  23: 'dreamcast',
  29: 'mega_drive',
};

/** ArrHub's name for an IGDB platform id. */
export const platformOf = (igdbId: number): GamePlatform => platformIds[igdbId] ?? 'other';

/** The regions IGDB dates releases in. */
export const igdbRegions = [
  'europe',
  'north_america',
  'australia',
  'new_zealand',
  'japan',
  'china',
  'asia',
  'worldwide',
  'korea',
  'brazil',
] as const;
export type IgdbRegion = (typeof igdbRegions)[number] | 'other';

/** How exact a release date is. A quarter or a year is all IGDB knows of some. */
export type IgdbDatePrecision = 'day' | 'month' | 'quarter' | 'year' | 'unknown';

/** A platform a game came out on, with IGDB's name for it. */
export interface IgdbPlatform {
  igdbId: string;
  /** ArrHub's platform, or `other`. */
  platform: GamePlatform;
  name?: string;
  abbreviation?: string;
}

/** When a game came out, or comes out, on one platform in one region. */
export interface IgdbReleaseDate {
  platform?: IgdbPlatform;
  region: IgdbRegion;
  precision: IgdbDatePrecision;
  /** The day, only when IGDB knows it to the day. */
  date?: string;
  year?: number;
  /** Only when IGDB knows it to the month or the day. */
  month?: number;
  /** IGDB's own words for it, such as `Q3 2026` or `TBD`. */
  human?: string;
}

const regionNames: ReadonlySet<string> = new Set(igdbRegions);

/** The deprecated `region` number is 1 to 10, in the order of `igdbRegions`. */
const regionOf = (answer: IgdbReleaseDateAnswer): IgdbRegion => {
  const name = answer.release_region?.region;
  if (name !== undefined) return regionNames.has(name) ? (name as IgdbRegion) : 'other';
  const number = answer.region;
  return number !== undefined ? (igdbRegions[number - 1] ?? 'other') : 'other';
};

/** The deprecated `category` number is 0 to 7, as these formats. */
const categoryFormats = [
  'YYYYMMMMDD',
  'YYYYMMMM',
  'YYYY',
  'YYYYQ1',
  'YYYYQ2',
  'YYYYQ3',
  'YYYYQ4',
  'TBD',
];

const precisionOf = (answer: IgdbReleaseDateAnswer): IgdbDatePrecision => {
  const format =
    answer.date_format?.format ??
    (answer.category !== undefined ? categoryFormats[answer.category] : undefined);
  if (format === undefined) return answer.date !== undefined ? 'day' : 'unknown';
  if (format === 'YYYYMMMMDD') return 'day';
  if (format === 'YYYYMMMM') return 'month';
  if (format === 'YYYY') return 'year';
  if (/^YYYYQ[1-4]$/.test(format)) return 'quarter';
  return 'unknown';
};

/** The day in UTC. IGDB's dates are midnight UTC. */
const isoDate = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);
const utcYear = (seconds: number) => new Date(seconds * 1000).getUTCFullYear();
const utcMonth = (seconds: number) => new Date(seconds * 1000).getUTCMonth() + 1;

export const platformOfAnswer = (answer: IgdbPlatformAnswer): IgdbPlatform => ({
  igdbId: String(answer.id),
  platform: platformOf(answer.id),
  ...(answer.name !== undefined && { name: answer.name }),
  ...(answer.abbreviation !== undefined && { abbreviation: answer.abbreviation }),
});

export const releaseDateOf = (answer: IgdbReleaseDateAnswer): IgdbReleaseDate => {
  const precision = precisionOf(answer);
  const { date } = answer;
  const known = precision !== 'unknown';
  const year = answer.y ?? (known && date !== undefined ? utcYear(date) : undefined);
  const month =
    precision === 'day' || precision === 'month'
      ? (answer.m ?? (date !== undefined ? utcMonth(date) : undefined))
      : undefined;
  return {
    ...(answer.platform && { platform: platformOfAnswer(answer.platform) }),
    region: regionOf(answer),
    precision,
    ...(precision === 'day' && date !== undefined && { date: isoDate(date) }),
    ...(known && year !== undefined && { year }),
    ...(month !== undefined && { month }),
    ...(answer.human !== undefined && { human: answer.human }),
  };
};

/** Earliest first, with dates IGDB doesn't know last. Then by platform and region. */
const byWhen = (left: IgdbReleaseDate, right: IgdbReleaseDate) => {
  const when = (value: IgdbReleaseDate) =>
    value.date ??
    (value.year !== undefined
      ? `${String(value.year)}-${String(value.month ?? 13).padStart(2, '0')}`
      : '~');
  const [first, second] = [when(left), when(right)];
  // Not localeCompare, which puts ~ before digits.
  return (
    (first < second ? -1 : first > second ? 1 : 0) ||
    (left.platform?.name ?? '').localeCompare(right.platform?.name ?? '') ||
    left.region.localeCompare(right.region)
  );
};

export const releaseDatesOf = (game: IgdbGameAnswer): IgdbReleaseDate[] =>
  (game.release_dates ?? []).map(releaseDateOf).sort(byWhen);

export const platformsOf = (game: IgdbGameAnswer): IgdbPlatform[] =>
  (game.platforms ?? []).map(platformOfAnswer);

export const coverUrl = (imageId: string, imageUrl = defaultImageUrl): string | undefined =>
  /^\w+$/.test(imageId) ? `${imageUrl}${coverSize}/${imageId}.jpg` : undefined;

/** Throws when the game can't be a `MetadataTitle`. */
export const gameTitle = (game: IgdbGameAnswer, imageUrl = defaultImageUrl): MetadataTitle => {
  const name = game.name.trim();
  const alternatives = (game.alternative_names ?? [])
    .map((alternative) => alternative.name?.trim() ?? '')
    .filter((alternative) => alternative !== '' && alternative !== name);
  const first = game.first_release_date;
  const poster = game.cover?.image_id ? coverUrl(game.cover.image_id, imageUrl) : undefined;
  const summary = game.summary?.trim();
  return MetadataTitleSchema.parse({
    mediaType: 'game',
    title: name,
    ...(first !== undefined && { year: utcYear(first), releaseDate: isoDate(first) }),
    ...(summary && { overview: summary }),
    externalIds: { igdb: String(game.id) },
    alternativeTitles: [...new Set(alternatives)],
    ...(poster !== undefined && { posterUrl: poster }),
  });
};

/** The games that make a title, leaving out any that can't. */
export const gameTitles = (
  games: readonly IgdbGameAnswer[],
  imageUrl = defaultImageUrl,
): MetadataTitle[] =>
  games.flatMap((game) => {
    try {
      return [gameTitle(game, imageUrl)];
    } catch {
      return [];
    }
  });
