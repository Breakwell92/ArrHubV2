// MusicBrainz metadata provider: artists, albums, editions and track lists, with cover art from
// the Cover Art Archive. No key needed.
export { MusicBrainzMetadataProvider, cacheTtl } from './provider.js';
export type { AlbumType, ArtistAlbumsFilter, MusicBrainzOptions } from './provider.js';
export type {
  MusicBrainzAlbum,
  MusicBrainzArtist,
  MusicBrainzRelease,
  MusicBrainzReleaseDetails,
  MusicBrainzTrack,
} from './map.js';
export {
  contactPattern,
  defaultApiUrl,
  defaultContact,
  defaultCoverArtUrl,
  minIntervalMs,
  userAgentOf,
} from './client.js';
export type { ResponseCache } from './client.js';
