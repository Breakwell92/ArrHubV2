// Games media module: console and PC games, with the platform chosen when searching.
export { applyOverrides, gameCategories, withPlatformCategories } from './categories.js';
export type { CategoryOverrides } from './categories.js';
export { cleanGameTitle, withoutEdition } from './clean-title.js';
export { selectGameFiles } from './files.js';
export { createGamesModule } from './games-module.js';
export type { GamesModuleOptions } from './games-module.js';
export {
  gameFolderOfFiles,
  gamePlaceholder,
  gameRef,
  lookUpGame,
  newGame,
  platformOfFile,
  platformsOnOffer,
  withGameDetails,
  withoutGameDetails,
} from './library.js';
export type { GameChoices, NewGame } from './library.js';
export { matchGameRelease } from './match.js';
export { buildGamePath, gameFolder, safeName } from './naming.js';
export { gamePlatforms, platformInfo, platformOfFolder } from './platforms.js';
export { buildGameQueries } from './queries.js';
export { gameStatus, platformStatus, searchPlatforms } from './wanted.js';
export type { PlatformState, PlatformsOf } from './wanted.js';
