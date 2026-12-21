// IGDB metadata provider: games, with platforms and release dates. Signs in through Twitch.
export { IgdbMetadataProvider, cacheTtl } from './provider.js';
export type { IgdbGame, IgdbOptions } from './provider.js';
export { defaultApiUrl, defaultRequestsPerSecond } from './client.js';
export type { ResponseCache } from './client.js';
export { defaultTokenUrl } from './twitch.js';
export { defaultImageUrl, igdbRegions, platformOf } from './map.js';
export type { IgdbDatePrecision, IgdbPlatform, IgdbRegion, IgdbReleaseDate } from './map.js';
