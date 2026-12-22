import { PluginError } from '@arrhub/contracts';
import type {
  CallOptions,
  LibraryItem,
  MediaTypeModule,
  MetadataProvider,
  Title,
} from '@arrhub/contracts';
import { gameReleaseParser } from '@arrhub/parser';
import { selectGameFiles } from './files.js';
import { lookUpGame, withGameDetails } from './library.js';
import { matchGameRelease } from './match.js';
import { buildGamePath } from './naming.js';
import { buildGameQueries } from './queries.js';
import { searchPlatforms } from './wanted.js';
import type { PlatformsOf } from './wanted.js';

export interface GamesModuleOptions {
  /** IGDB. */
  metadata: MetadataProvider;
  /** Each game's platforms. Without it, a search is for the platform chosen, or for any. */
  platformsOf?: PlatformsOf;
  /**
   * The game's own folder, from where its files already are, such as `Starfall Odyssey (2019)`.
   * New files go in a folder of that name, so a game with files needs nothing from IGDB to import.
   */
  folderOf?: (title: Title) => string | undefined;
}

/**
 * The game with IGDB's name, year and other names, which the library doesn't store. Throws a
 * `PluginError` when IGDB can't say, so that nothing is searched for or named after a placeholder.
 */
async function withIgdbDetails(
  metadata: MetadataProvider,
  item: LibraryItem,
  options?: CallOptions,
): Promise<LibraryItem> {
  if (item.title.externalIds.igdb === undefined) {
    throw new PluginError('not_found', 'This game has no IGDB id, so its name is not known');
  }
  const found = await lookUpGame(metadata, item.title.externalIds, options);
  if (!found) throw new PluginError('not_found', 'IGDB no longer knows this game');
  return { ...item, title: withGameDetails(item.title, found) };
}

/** Everything specific to games. A search names a platform, and the matcher keeps to it. */
export function createGamesModule({
  metadata,
  platformsOf,
  folderOf,
}: GamesModuleOptions): MediaTypeModule {
  return {
    id: 'game',
    metadata,
    parser: gameReleaseParser,
    // The name comes from IGDB each time: a game's files, once there are some, name its folder.
    prepare: async (item, purpose, options) =>
      purpose === 'import' && folderOf?.(item.title) !== undefined
        ? item
        : withIgdbDetails(metadata, item, options),
    buildQueries: (item, scope) =>
      buildGameQueries(item, scope, searchPlatforms(item, platformsOf)),
    matchRelease: (release, item) =>
      matchGameRelease(release, item, searchPlatforms(item, platformsOf)),
    selectFiles: selectGameFiles,
    // The release's platform, or the one the game is wanted on when the name says none.
    buildPath: (request) => {
      const [only, ...others] = searchPlatforms(request.item, platformsOf);
      const platform =
        request.release.platform ?? (only !== undefined && others.length === 0 ? only : 'other');
      return buildGamePath(request, platform, folderOf?.(request.item.title));
    },
  };
}
