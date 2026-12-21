// AniList metadata provider: anime, with Discover rows. No key needed.
export { AniListMetadataProvider, cacheTtl, canBrowseAniList } from './provider.js';
export type {
  AniListBrowsedTitle,
  AniListBrowseFilter,
  AniListBrowser,
  AniListFormat,
  AniListOptions,
} from './provider.js';
export { defaultApiUrl, defaultRequestsPerMinute } from './client.js';
export type { ResponseCache } from './client.js';
