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

// What a library game keeps of the provider's description.
const details = [
  'title',
  'originalTitle',
  'year',
  'releaseDate',
  'originalLanguage',
  'overview',
  'externalIds',
  'alternativeTitles',
  'posterUrl',
  'backdropUrl',
] as const satisfies readonly (keyof MetadataTitle & keyof Title)[];

/** A new library game from what the provider says and what the person chose. */
export function newGame(found: MetadataTitle, choices: GameChoices): NewGame {
  const kept = Object.fromEntries(
    details.filter((key) => found[key] !== undefined).map((key) => [key, found[key]]),
  ) as Pick<MetadataTitle, (typeof details)[number]>;
  const sortTitle = found.title.replace(/^(?:the|an?) +(?=\S)/i, '');
  return {
    ...kept,
    ...(sortTitle !== found.title && { sortTitle }),
    mediaType: 'game',
    monitored: choices.monitored ?? true,
    waitForMatch: false,
    ...(choices.qualityProfileId !== undefined && { qualityProfileId: choices.qualityProfileId }),
    ...(choices.rootFolder !== undefined && { rootFolder: choices.rootFolder }),
    ...(choices.languagePreference !== undefined && {
      languagePreference: choices.languagePreference,
    }),
  };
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
