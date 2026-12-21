import type { Title, TitleStatus, WantedGamePlatform } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { gameStatus, platformOfFile, platformStatus } from '@arrhub/media-games';
import type { PlatformState } from '@arrhub/media-games';

/** Each platform the game is wanted on, and whether the library has a file for it. */
export const platformStates = (database: Database, title: Pick<Title, 'id'>): PlatformState[] => {
  const files = database.files.listByTitle(title.id);
  const have = new Set(
    files.map((file) =>
      platformOfFile(
        file.path,
        file.releaseId === undefined
          ? undefined
          : database.releases.get(file.releaseId)?.parsed.platform,
      ),
    ),
  );
  return database.gamePlatforms
    .list(title.id)
    .map(({ platform, monitored }) => ({ platform, monitored, hasFile: have.has(platform) }));
};

/** As the API gives them. */
export const wantedPlatforms = (states: readonly PlatformState[]): WantedGamePlatform[] =>
  states.map(({ platform, monitored, hasFile }) => ({
    platform,
    monitored,
    status: platformStatus({ monitored, hasFile }),
  }));

/** A game's status, from its platforms and files. */
export const gameLibraryStatus = (database: Database, title: Title): TitleStatus =>
  gameStatus(title, platformStates(database, title), database.files.listByTitle(title.id).length);
