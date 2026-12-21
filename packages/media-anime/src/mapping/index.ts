// The community mapping from AniList and AniDB entries to TVDB seasons and episodes.
export { MappingListError, parseAnimeList, parseEpisodeList } from './anime-lists.js';
export type { AnimeListEntry, EpisodeMapping } from './anime-lists.js';
export { parseFribbList } from './fribb.js';
export type { AniListLink } from './fribb.js';
export { AnimeMapping, fromAbsolute, fromTvdb, placeEpisodes, toTvdb } from './mapping.js';
export type { MappedAnime, PlacedEpisode, TvdbEpisode, TvdbNumber } from './mapping.js';
export {
  AnimeMappingStore,
  animeListsUrl,
  defaultMaxBytes,
  defaultTimeoutMs,
  fribbListUrl,
  mappingFileName,
} from './store.js';
export type { AnimeMappingSource, AnimeMappingStoreOptions } from './store.js';
