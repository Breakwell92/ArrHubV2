import { gameRoutes } from '@arrhub/contracts';
import type { GameCategoryIndexer, IndexerId } from '@arrhub/contracts';
import { gameCategories, gamePlatforms } from '@arrhub/media-games';
import type { FeatureContext } from '../../../app/feature.js';
import { fail } from '../../../app/problem.js';
import { invalid } from '../kind.js';

/**
 * The settings' game category map: which of each indexer's game categories hold which platform.
 * A search for a game asks only the categories mapped to its platform.
 */
export const gameCategoryRoutes = ({ route, database, registry, log }: FeatureContext) => {
  const entry = async (indexerId: IndexerId, name: string): Promise<GameCategoryIndexer> => {
    const provider = registry.indexers.get(indexerId);
    if (!provider) {
      return { indexerId, name, categories: [], error: 'The indexer is turned off or not set up' };
    }
    try {
      const capabilities = await provider.getCapabilities();
      const categories = gameCategories(capabilities, database.gameCategories.get(indexerId));
      return { indexerId, name, categories };
    } catch (error) {
      log.warn({ err: error, indexerId }, "an indexer's categories could not be read");
      return {
        indexerId,
        name,
        categories: [],
        error: "The indexer's categories could not be read",
      };
    }
  };

  route(gameRoutes.categories).handle(async () => ({
    platforms: [...gamePlatforms],
    indexers: await Promise.all(database.indexers.list().map(({ id, name }) => entry(id, name))),
  }));

  route(gameRoutes.setCategories).handle(async ({ params, body }) => {
    const indexer = database.indexers.get(params.indexerId) ?? fail(404, 'No such indexer');
    const known = await entry(indexer.id, indexer.name);
    if (known.error !== undefined) fail(409, known.error);
    body.categories.forEach(({ id }, index) => {
      if (!known.categories.some((category) => category.id === id)) {
        invalid(`body.categories.${String(index)}.id`, 'the indexer has no such game category');
      }
    });
    database.transaction(() => {
      for (const { id, platforms } of body.categories) {
        database.gameCategories.set(indexer.id, id, platforms);
      }
    });
    return entry(indexer.id, indexer.name);
  });
};
