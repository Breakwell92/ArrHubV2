import { TmdbMetadataProvider } from '@arrhub/metadata-tmdb';
import { defineFeature } from '../../app/feature.js';

/** TMDB, for films and series, when there is a key for it. */
export default defineFeature(({ config, database, registry, log }) => {
  const credential = config.secrets.tmdb;
  if (credential === undefined) {
    log.info('there is no TMDB key, so films and series have no metadata from TMDB');
    return;
  }
  registry.metadata.register(
    new TmdbMetadataProvider({
      credential,
      ...(config.tmdbUrl !== undefined && { apiUrl: config.tmdbUrl }),
      ...(config.tmdbImageUrl !== undefined && { imageUrl: config.tmdbImageUrl }),
      cache: {
        get: (key) => database.cache.get('tmdb', key),
        set: (key, value, ttlSeconds) => {
          database.cache.set('tmdb', key, value, ttlSeconds);
        },
      },
    }),
  );
});
