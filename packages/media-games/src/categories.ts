import type {
  CallOptions,
  GameCategory,
  GamePlatform,
  IndexerCapabilities,
  IndexerCategory,
  IndexerProvider,
  IndexerQuery,
} from '@arrhub/contracts';

/** An indexer's game categories changed in the settings: category id to the platforms it holds. */
export type CategoryOverrides = ReadonlyMap<number, readonly GamePlatform[]>;

/** The categories with the platforms the settings give them. A changed one is a game category. */
export function applyOverrides(
  categories: readonly IndexerCategory[],
  overrides: CategoryOverrides | undefined,
): IndexerCategory[] {
  return categories.map((category) => {
    const platforms = overrides?.get(category.id);
    if (platforms === undefined) return category;
    const mediaTypes = category.mediaTypes.includes('game')
      ? category.mediaTypes
      : [...category.mediaTypes, 'game' as const];
    return { ...category, mediaTypes, platforms: [...platforms] };
  });
}

/** An indexer's game categories, as its definition has them and as searches use them. */
export function gameCategories(
  capabilities: IndexerCapabilities,
  overrides: CategoryOverrides | undefined,
): GameCategory[] {
  return capabilities.categories
    .filter(({ mediaTypes }) => mediaTypes.includes('game'))
    .map(({ id, name, platforms }) => {
      const own = overrides?.get(id);
      return {
        id,
        name,
        defaultPlatforms: [...platforms],
        platforms: [...(own ?? platforms)],
        changed: own !== undefined,
      };
    });
}

/**
 * The provider, searching the categories the settings map to a game's platform instead of its
 * definition's. Unchanged for every other search, and for an indexer whose map wasn't changed.
 */
export function withPlatformCategories(
  provider: IndexerProvider,
  overridesOf: (indexerId: IndexerProvider['indexerId']) => CategoryOverrides | undefined,
): IndexerProvider {
  const overrides = () => {
    const found = overridesOf(provider.indexerId);
    return found !== undefined && found.size > 0 ? found : undefined;
  };
  const getCapabilities = async (options?: CallOptions): Promise<IndexerCapabilities> => {
    const capabilities = await provider.getCapabilities(options);
    const own = overrides();
    return own === undefined
      ? capabilities
      : { ...capabilities, categories: applyOverrides(capabilities.categories, own) };
  };
  return {
    indexerId: provider.indexerId,
    getCapabilities,
    search: async (query: IndexerQuery, options?: CallOptions) => {
      const { mediaType, platform } = query;
      if (mediaType !== 'game' || platform === undefined || query.categories !== undefined) {
        return provider.search(query, options);
      }
      if (overrides() === undefined) return provider.search(query, options);
      const categories = (await getCapabilities(options)).categories
        .filter(
          ({ mediaTypes, platforms }) =>
            mediaTypes.includes('game') && platforms.includes(platform),
        )
        .map(({ id }) => id);
      if (categories.length === 0) return [];
      return provider.search({ ...query, categories }, options);
    },
    test: (options) => provider.test(options),
    fetchDetails: (detailsUrl, options) => provider.fetchDetails(detailsUrl, options),
    fetchTorrent: (downloadUrl, options) => provider.fetchTorrent(downloadUrl, options),
  };
}
