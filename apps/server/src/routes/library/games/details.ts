import { canReadCache } from '@arrhub/contracts';
import type { CallOptions, MetadataCacheReader, MetadataRef, Title } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { gameRef, withGameDetails } from '@arrhub/media-games';
import type { FeatureContext } from '../../../app/feature.js';

/*
 * IGDB's terms (Twitch's developer agreement) allow its content to be cached for 24 hours and no
 * longer, so the library stores only a game's IGDB id. Its name, year, summary and cover are filled
 * in from IGDB's day-long cache when a game is shown: `warm` asks IGDB for what the cache lacks, as
 * few requests as it can, and `fill` reads the cache. Without IGDB, or before it answers, a game
 * shows its placeholder name.
 */

export interface GameDetails {
  /** The title with IGDB's details when it is a game IGDB's cache has. Any other as it is. */
  fill<T extends Title>(title: T): T;
  /** Asks IGDB for the games among these that its cache lacks. Never throws. */
  warm(titles: readonly Title[], options?: CallOptions): Promise<void>;
  /** Warms every game in the library. */
  warmAll(options?: CallOptions): Promise<void>;
}

const instances = new WeakMap<FeatureContext['registry'], GameDetails>();

/** The server's one `GameDetails`, reading IGDB as registered when it is asked. */
export const gameDetailsOf = ({
  registry,
  database,
  log,
}: Pick<FeatureContext, 'registry' | 'database' | 'log'>): GameDetails => {
  const known = instances.get(registry);
  if (known) return known;
  const igdb = (): MetadataCacheReader | undefined => {
    const provider = registry.metadata.get('igdb');
    return canReadCache(provider) ? provider : undefined;
  };
  const refOf = (title: Title): MetadataRef | undefined =>
    title.mediaType === 'game' ? gameRef(title.externalIds) : undefined;

  const details: GameDetails = {
    fill: (title) => {
      const ref = refOf(title);
      const found = ref === undefined ? undefined : igdb()?.cached(ref);
      return found ? withGameDetails(title, found) : title;
    },
    warm: async (titles, options) => {
      const provider = igdb();
      if (!provider) return;
      const refs = titles
        .map(refOf)
        .filter((ref) => ref !== undefined && provider.cached(ref) === undefined);
      if (refs.length === 0) return;
      try {
        await provider.getMany(refs as MetadataRef[], options);
      } catch (error) {
        log.warn({ err: error, games: refs.length }, "IGDB could not be asked for games' names");
      }
    },
    warmAll: (options) => details.warm(database.titles.list({ mediaType: 'game' }), options),
  };
  instances.set(registry, details);
  return details;
};

/**
 * The database as the search and import see it: each game read with IGDB's details from the cache,
 * so the queue, Needs attention and cleanup suggestions show its name. Writes are the database's own,
 * and nothing read here is written back.
 */
export const withGameDetailsIn = <Store extends Pick<Database, 'titles'>>(
  database: Store,
  details: Pick<GameDetails, 'fill'>,
): Omit<Store, 'titles'> & {
  titles: Pick<Database['titles'], 'get' | 'list' | 'listByExternalId'>;
} => {
  const { titles } = database;
  const fill = (title: Title | undefined) =>
    title === undefined ? undefined : details.fill(title);
  return {
    ...database,
    titles: {
      get: (id) => fill(titles.get(id)),
      list: (filter) => titles.list(filter).map((title) => details.fill(title)),
      listByExternalId: (mediaType, provider, value) =>
        titles.listByExternalId(mediaType, provider, value).map((title) => details.fill(title)),
    },
  };
};
