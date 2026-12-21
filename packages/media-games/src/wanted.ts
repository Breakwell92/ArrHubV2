import type { GamePlatform, LibraryItem, Title, TitleStatus } from '@arrhub/contracts';

/** A platform a game is wanted on, and whether the library has a file for it. */
export interface PlatformState {
  platform: GamePlatform;
  monitored: boolean;
  hasFile: boolean;
}

/** Where the module learns a game's platforms. The server reads them from the database. */
export type PlatformsOf = (title: Title) => readonly PlatformState[];

/**
 * The platforms a search is for: the one chosen when searching, or else each monitored one that
 * has no file yet. When all have files, as for an upgrade, every monitored one.
 */
export function searchPlatforms(item: LibraryItem, platformsOf?: PlatformsOf): GamePlatform[] {
  if (item.platform !== undefined) return [item.platform];
  const monitored = (platformsOf?.(item.title) ?? []).filter(({ monitored: on }) => on);
  const missing = monitored.filter(({ hasFile }) => !hasFile);
  return (missing.length > 0 ? missing : monitored).map(({ platform }) => platform);
}

/** One platform's state, as a title's status is. */
export const platformStatus = ({ monitored, hasFile }: Omit<PlatformState, 'platform'>) =>
  hasFile ? 'downloaded' : monitored ? 'wanted' : 'missing';

/**
 * Downloaded once every monitored platform has a file. Wanted while a monitored platform has none
 * and the game is monitored. A game with no platforms goes by its files alone.
 */
export function gameStatus(
  game: Pick<Title, 'monitored'>,
  platforms: readonly Omit<PlatformState, 'platform'>[],
  fileCount: number,
): TitleStatus {
  if (platforms.length === 0)
    return fileCount > 0 ? 'downloaded' : game.monitored ? 'wanted' : 'missing';
  const missing = platforms.filter(({ monitored, hasFile }) => monitored && !hasFile);
  const any = platforms.some(({ hasFile }) => hasFile) || fileCount > 0;
  if (missing.length === 0 && any) return 'downloaded';
  if (game.monitored && missing.length > 0) return 'wanted';
  return any ? 'downloaded' : 'missing';
}
