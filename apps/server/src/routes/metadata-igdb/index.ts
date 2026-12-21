import { IgdbMetadataProvider } from '@arrhub/metadata-igdb';
import { defineFeature } from '../../app/feature.js';

/**
 * IGDB, for games, when there is a Twitch client id and secret for it: `secrets.igdb_client_id` and
 * `secrets.igdb_client_secret`, or `ARRHUB_SECRET_IGDB_CLIENT_ID` and `ARRHUB_SECRET_IGDB_CLIENT_SECRET`.
 */
export default defineFeature(({ config, database, registry, log }) => {
  const clientId = config.secrets.igdb_client_id;
  const clientSecret = config.secrets.igdb_client_secret;
  if (clientId === undefined || clientSecret === undefined) {
    log.info('there is no IGDB client id and secret, so games have no metadata from IGDB');
    return;
  }
  registry.metadata.register(
    new IgdbMetadataProvider({
      clientId,
      clientSecret,
      // The Twitch token stays in memory. Only IGDB's answers are kept.
      cache: {
        get: (key) => database.cache.get('igdb', key),
        set: (key, value, ttlSeconds) => {
          database.cache.set('igdb', key, value, ttlSeconds);
        },
      },
    }),
  );
});
