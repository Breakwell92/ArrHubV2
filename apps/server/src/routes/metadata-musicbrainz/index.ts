import { MusicBrainzMetadataProvider } from '@arrhub/metadata-musicbrainz';
import { defineFeature } from '../../app/feature.js';

/** MusicBrainz, for music, with covers from the Cover Art Archive. It needs no key. */
export default defineFeature(({ config, database, registry }) => {
  registry.metadata.register(
    new MusicBrainzMetadataProvider({
      ...(config.musicbrainzContact !== undefined && { contact: config.musicbrainzContact }),
      cache: {
        get: (key) => database.cache.get('musicbrainz', key),
        set: (key, value, ttlSeconds) => {
          database.cache.set('musicbrainz', key, value, ttlSeconds);
        },
      },
    }),
  );
});
