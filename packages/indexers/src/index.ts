// Torznab and Cardigann-style indexers, and the indexer manager.
export { TorznabIndexer, type TorznabConfig } from './torznab/torznab.js';
export { builtInDefinitions } from './cardigann/builtin.js';
export { CardigannIndexer, type CardigannConfig } from './cardigann/cardigann.js';
export {
  parseDefinition,
  type CardigannDefinition,
  type Setting as CardigannSetting,
} from './cardigann/definition.js';
export { DefinitionError } from './cardigann/errors.js';
export {
  createIndexerProvider,
  IndexerManager,
  type CreateProvider,
  type IndexerManagerOptions,
  type ProviderSettings,
  type StoredIndexer,
} from './manager/manager.js';
export {
  asPluginError,
  dedupe,
  defaultSearchTimeoutMs,
  searchAll,
  supports,
  untilAborted,
  type IndexerOutcome,
  type IndexerSearchError,
  type SearchAllOptions,
  type SearchAllResult,
} from './manager/search-all.js';
export { shareableMagnet, type SharedTorrent } from './magnet.js';
export { HealthRecordingProvider, nextHealth, type HealthStore } from './manager/health.js';
export {
  backedOffUntil,
  BackedOffError,
  backoffMs,
  BackoffProvider,
  defaultBackoff,
  HealthTracker,
  statsWindow,
  type BackoffPolicy,
  type HealthListener,
  type IndexerStats,
} from './health/index.js';
