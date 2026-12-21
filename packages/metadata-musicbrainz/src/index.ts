// MusicBrainz metadata provider: artists, albums, editions and track lists, with cover art from
// the Cover Art Archive. No key needed.
export { MusicBrainzMetadataProvider, cacheTtl } from './provider.js';
// Artists, albums and editions have the contract's types: MetadataArtist, MetadataAlbum and the
// rest, with MetadataMusicDescriber.
export type { MusicBrainzOptions } from './provider.js';
export {
  contactPattern,
  defaultApiUrl,
  defaultContact,
  defaultCoverArtUrl,
  minIntervalMs,
  userAgentOf,
} from './client.js';
export type { ResponseCache } from './client.js';
