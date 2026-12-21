// Anime media module: the series module's pieces with AniList and absolute numbers.
export { createAnimeModule } from './anime-module.js';
export type { AnimeModuleOptions } from './anime-module.js';
export { preferAnimeIndexers, preferredAnimeIndexers } from './indexers.js';
export {
  aniListRef,
  animeDefaultLanguage,
  animeNumbering,
  animeStatus,
  fetchAnimeEpisodes,
  linkedIds,
  lookUpAnime,
  newAnime,
  placed,
} from './library.js';
export type { AnimeEpisodes, AnimeNumbering } from './library.js';
export { animeNumbers, matchAnimeRelease, selectAnimeFiles } from './matcher/match.js';
export { defaultAnimeNaming } from './naming.js';
export { buildAnimeQueries } from './queries.js';
export {
  AnimeMapping,
  AnimeMappingStore,
  MappingListError,
  animeListsUrl,
  fribbListUrl,
  fromAbsolute,
  fromTvdb,
  mappingFileName,
  parseAnimeList,
  parseFribbList,
  placeEpisodes,
  toTvdb,
} from './mapping/index.js';
export type {
  AnimeListEntry,
  AnimeMappingSource,
  AnimeMappingStoreOptions,
  AniListLink,
  EpisodeMapping,
  MappedAnime,
  PlacedEpisode,
  TvdbEpisode,
  TvdbNumber,
} from './mapping/index.js';
