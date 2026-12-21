import type { MediaTypeModule, MetadataProvider } from '@arrhub/contracts';
import { gameReleaseParser } from '@arrhub/parser';
import { selectGameFiles } from './files.js';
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
}

/** Everything specific to games. A search names a platform, and the matcher keeps to it. */
export function createGamesModule({ metadata, platformsOf }: GamesModuleOptions): MediaTypeModule {
  return {
    id: 'game',
    metadata,
    parser: gameReleaseParser,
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
      return buildGamePath(request, platform);
    },
  };
}
