import { AniListMetadataProvider } from '@arrhub/metadata-anilist';
import { defineFeature } from '../../app/feature.js';

/** AniList, for anime. It needs no key, so it is always on. */
export default defineFeature(({ config, database, registry }) => {
  registry.metadata.register(
    new AniListMetadataProvider({
      ...(config.anilistUrl !== undefined && { url: config.anilistUrl }),
      cache: {
        get: (key) => database.cache.get('anilist', key),
        set: (key, value, ttlSeconds) => {
          database.cache.set('anilist', key, value, ttlSeconds);
        },
      },
    }),
  );
});
