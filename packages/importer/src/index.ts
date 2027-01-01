// Download monitor and file import.
export { continueImport } from './hook.js';
export type {
  ImportCandidate,
  PostImportDecision,
  PostImportHook,
  PostImportInput,
} from './hook.js';
export { Importer, QueueError, retryFailedMs } from './importer.js';
export { inside, mapPath, strictlyInside } from './paths.js';
export type { PathMapping } from './paths.js';
export type {
  ImporterDeps,
  ImporterLog,
  ImporterSettings,
  ImporterStore,
  ImportRecord,
} from './ports.js';
export { placeFile } from './transfer.js';
export type { FileSystem, Placed } from './transfer.js';
export { FailureError, FailureHandler, failureTimeouts } from './failures/failures.js';
export type { FailureTimeouts } from './failures/failures.js';
export { categoryPrefix, isOurs } from './failures/ports.js';
export type { FailureDeps, FailureStore } from './failures/ports.js';
export { FileTypeCheck } from './filetypes/check.js';
export type { FileTypeDeps } from './filetypes/check.js';
export { decideFiles } from './filetypes/policy.js';
export type { FileDecision } from './filetypes/policy.js';
export { SeedingCleaner } from './seeding/seeding.js';
export type { SeedingDeps, SeedTarget } from './seeding/seeding.js';
export {
  CleanupAdvisor,
  CleanupError,
  defaultDiskWarningGb,
  diskWarningBytes,
  downloadFolders,
  foldersWithRoles,
  formatBytes,
  isLow,
  lowSpaceMessage,
  markLow,
  deleteLibraryFile,
  removeSupersededFile,
  seedingDone,
} from './disk/index.js';
export type {
  CleanupDeps,
  CleanupResult,
  CleanupStore,
  DiskFolders,
  FileFacts,
  ReadFile,
  RemoveFileOptions,
} from './disk/index.js';
