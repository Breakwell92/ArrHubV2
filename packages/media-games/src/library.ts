import { canDescribeGames } from '@arrhub/contracts';
import type {
  CallOptions,
  ExternalIds,
  GamePlatform,
  MetadataProvider,
  MetadataRef,
  MetadataTitle,
  Title,
} from '@arrhub/contracts';
import { platformOfFolder } from './platforms.js';

export type NewGame = Omit<Title, 'id' | 'createdAt' | 'updatedAt'>;

/** What the person chose when adding a game. */
export type GameChoices = Partial<
  Pick<Title, 'monitored' | 'qualityProfileId' | 'rootFolder' | 'languagePreference'>
>;

/** The id to look a game up by at IGDB. */
export const gameRef = (ids: ExternalIds): MetadataRef | undefined =>
  ids.igdb === undefined ? undefined : { mediaType: 'game', source: 'igdb', id: ids.igdb };

/** The game as IGDB describes it. Undefined when it has no IGDB id, or IGDB doesn't know it. */
export async function lookUpGame(
  metadata: MetadataProvider,
  ids: ExternalIds,
  options?: CallOptions,
): Promise<MetadataTitle | undefined> {
  const ref = gameRef(ids);
  if (ref === undefined) return undefined;
  const found = await metadata.get(ref, options);
  return found?.mediaType === 'game' ? found : undefined;
}

/**
 * The platforms the game came out on, ArrHub's own and each once, in IGDB's order. Empty when the
 * provider can't say. For choosing platforms only: never a model's input.
 */
export async function platformsOnOffer(
  metadata: MetadataProvider,
  ids: ExternalIds,
  options?: CallOptions,
): Promise<GamePlatform[]> {
  const ref = gameRef(ids);
  if (ref === undefined || !canDescribeGames(metadata)) return [];
  const game = await metadata.game(ref, options);
  return [
    ...new Set(
      (game?.platforms ?? []).map(({ platform }) => platform).filter((one) => one !== 'other'),
    ),
  ];
}

/*
 * IGDB's terms (Twitch's developer agreement) allow its content to be cached for 24 hours, and
 * no more. So a library game keeps only its IGDB id and what the person chose, and everything
 * IGDB says, such as the name, year, summary and cover, is filled in when the game is shown or
 * searched for, from IGDB or its day-long cache.
 */

/** What stands in for a game's name in the library, which never stores IGDB's. */
export const gamePlaceholder = (igdbId: string): string => `IGDB game ${igdbId}`;

// What IGDB describes, and a stored game leaves out.
const fromIgdb = [
  'title',
  'sortTitle',
  'originalTitle',
  'year',
  'releaseDate',
  'originalLanguage',
  'overview',
  'alternativeTitles',
  'posterUrl',
  'backdropUrl',
] as const satisfies readonly (keyof Title)[];

/**
 * A new library game: its IGDB id and what the person chose, with a placeholder for the name.
 * Nothing else IGDB says is stored.
 */
export function newGame(found: MetadataTitle, choices: GameChoices): NewGame {
  const igdb = found.externalIds.igdb;
  if (igdb === undefined) throw new Error('A game needs an IGDB id');
  return {
    mediaType: 'game',
    title: gamePlaceholder(igdb),
    alternativeTitles: [],
    externalIds: { igdb },
    monitored: choices.monitored ?? true,
    waitForMatch: false,
    ...(choices.qualityProfileId !== undefined && { qualityProfileId: choices.qualityProfileId }),
    ...(choices.rootFolder !== undefined && { rootFolder: choices.rootFolder }),
    ...(choices.languagePreference !== undefined && {
      languagePreference: choices.languagePreference,
    }),
  };
}

/** The stored game without anything IGDB says, as the library keeps it. */
export function withoutGameDetails<T extends Title>(title: T): T {
  const igdbKeys: readonly string[] = fromIgdb;
  const kept = Object.fromEntries(
    Object.entries(title).filter(([key]) => !igdbKeys.includes(key)),
  ) as Omit<T, (typeof fromIgdb)[number]>;
  const igdb = title.externalIds.igdb;
  return {
    ...kept,
    title: igdb === undefined ? title.title : gamePlaceholder(igdb),
    alternativeTitles: [],
  } as unknown as T;
}

/** The stored game with IGDB's name, year, summary and cover, for showing or searching. */
export function withGameDetails<T extends Title>(title: T, found: MetadataTitle): T {
  const sortTitle = found.title.replace(/^(?:the|an?) +(?=\S)/i, '');
  return {
    ...withoutGameDetails(title),
    title: found.title,
    ...(sortTitle !== found.title && { sortTitle }),
    ...(found.originalTitle !== undefined && { originalTitle: found.originalTitle }),
    ...(found.year !== undefined && { year: found.year }),
    ...(found.releaseDate !== undefined && { releaseDate: found.releaseDate }),
    ...(found.originalLanguage !== undefined && { originalLanguage: found.originalLanguage }),
    ...(found.overview !== undefined && { overview: found.overview }),
    alternativeTitles: [...found.alternativeTitles],
    ...(found.posterUrl !== undefined && { posterUrl: found.posterUrl }),
    ...(found.backdropUrl !== undefined && { backdropUrl: found.backdropUrl }),
  };
}

/**
 * The game's own folder, as its files on disk show it: the folder after the first platform folder,
 * as `buildGamePath` names them. ArrHub's own, so a game with files keeps its folder whatever IGDB
 * says now. Undefined when no file is in one.
 */
export function gameFolderOfFiles(paths: readonly string[]): string | undefined {
  for (const path of paths) {
    const parts = path.split(/[/\\]/).filter(Boolean);
    const at = parts.findIndex((part) => platformOfFolder(part) !== undefined);
    // The platform folder, the game's folder, then at least the file.
    if (at >= 0 && at + 2 < parts.length) return parts[at + 1];
  }
  return undefined;
}

/**
 * The platform a library file is for: its release's, or else the platform folder it is in, as
 * `buildGamePath` names them. Undefined when neither says.
 */
export function platformOfFile(
  path: string,
  releasePlatform: GamePlatform | undefined,
): GamePlatform | undefined {
  if (releasePlatform !== undefined) return releasePlatform;
  return path
    .split(/[/\\]/)
    .map(platformOfFolder)
    .find((platform) => platform !== undefined);
}
