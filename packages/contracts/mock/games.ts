import type {
  GameCategory,
  GameCategoryIndexer,
  GamePlatform,
  GamePlatformInfo,
  IndexerEntry,
  LibraryTitleDetail,
  RouteInput,
  Routes,
} from '@arrhub/contracts';
import { problemTypes } from '@arrhub/contracts';
import { fail } from './problem.js';

type Input<Name extends keyof Routes['games']> = RouteInput<Routes['games'][Name]>;

const platforms: GamePlatformInfo[] = [
  { platform: 'windows', name: 'Windows', folder: 'Windows', family: 'pc' },
  { platform: 'switch', name: 'Nintendo Switch', folder: 'Nintendo Switch', family: 'nintendo' },
  { platform: 'ps2', name: 'PlayStation 2', folder: 'PlayStation 2', family: 'playstation' },
  { platform: 'ps5', name: 'PlayStation 5', folder: 'PlayStation 5', family: 'playstation' },
  { platform: 'xbox_series', name: 'Xbox Series X|S', folder: 'Xbox Series', family: 'xbox' },
  { platform: 'snes', name: 'Super Nintendo', folder: 'Super Nintendo', family: 'nintendo' },
];

// Every mock indexer has the same two game categories.
const defaults: readonly Omit<GameCategory, 'platforms' | 'changed'>[] = [
  { id: 1000, name: 'Console', defaultPlatforms: ['switch', 'ps2', 'ps5', 'xbox_series', 'snes'] },
  { id: 4050, name: 'PC/Games', defaultPlatforms: ['windows'] },
];

/** Games' platforms and category maps, kept in memory. */
export const createMockGames = (deps: {
  detail: (titleId: string) => LibraryTitleDetail;
  /** The stored title, which keeps its platforms. */
  title: (titleId: string) => LibraryTitleDetail;
  indexers: () => readonly IndexerEntry[];
}) => {
  const changed = new Map<string, Map<number, GamePlatform[]>>();

  const indexerEntry = ({ id, name }: IndexerEntry): GameCategoryIndexer => ({
    indexerId: id,
    name,
    categories: defaults.map((category) => {
      const own = changed.get(id)?.get(category.id);
      return { ...category, platforms: own ?? [...category.defaultPlatforms], changed: !!own };
    }),
  });

  return {
    setPlatforms: ({ params, body }: Input<'setPlatforms'>): LibraryTitleDetail => {
      const title = deps.detail(params.titleId);
      if (title.mediaType !== 'game') {
        fail(400, 'Only a game has platforms', problemTypes.validationFailed);
      }
      // A platform keeps its file. A new one has none yet.
      const before = title.platforms ?? [];
      deps.title(title.id).platforms = body.platforms.map(({ platform, monitored = true }) => {
        const downloaded = before.some(
          (one) => one.platform === platform && one.status === 'downloaded',
        );
        return {
          platform,
          monitored,
          status: downloaded ? 'downloaded' : monitored ? 'wanted' : 'missing',
        };
      });
      return deps.detail(title.id);
    },
    categories: () => ({ platforms, indexers: deps.indexers().map(indexerEntry) }),
    setCategories: ({ params, body }: Input<'setCategories'>): GameCategoryIndexer => {
      const indexer =
        deps.indexers().find(({ id }) => id === params.indexerId) ?? fail(404, 'No such indexer');
      const own = changed.get(indexer.id) ?? new Map<number, GamePlatform[]>();
      for (const { id, platforms: chosen } of body.categories) {
        if (!defaults.some((category) => category.id === id)) {
          fail(
            400,
            `The indexer has no game category ${String(id)}`,
            problemTypes.validationFailed,
          );
        }
        if (chosen === null) own.delete(id);
        else own.set(id, chosen);
      }
      changed.set(indexer.id, own);
      return indexerEntry(indexer);
    },
  };
};
