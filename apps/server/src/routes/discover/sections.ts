import type {
  DiscoverRow,
  DiscoverSection,
  ExternalIds,
  MediaType,
  MetadataResult,
  MetadataTitle,
  Title,
} from '@arrhub/contracts';

/** One media type's rows, and the library titles its "Because you have" rows were asked for. */
export interface TypeRows {
  rows: readonly DiscoverRow[];
  seeds: readonly Pick<Title, 'id' | 'title'>[];
}

/** The ids a library title is matched by, as the library checks for one already added. */
const matchedBy: Record<MediaType, readonly (keyof ExternalIds)[]> = {
  film: ['tmdb', 'imdb'],
  series: ['tmdb', 'tvdb', 'imdb'],
  // A sequel often shares its TVDB id with the first season.
  anime: ['anilist'],
  music: [],
  game: [],
};

const keysOf = (mediaType: MediaType, ids: ExternalIds) =>
  matchedBy[mediaType].flatMap((source) => {
    const id = ids[source];
    return id === undefined ? [] : [`${mediaType}:${source}=${id}`];
  });

/** Finds the library title a suggestion is, by its ids. */
export const libraryIndex = (titles: readonly Title[]) => {
  const byKey = new Map<string, Title>();
  for (const title of titles) {
    for (const key of keysOf(title.mediaType, title.externalIds)) {
      if (!byKey.has(key)) byKey.set(key, title);
    }
  }
  return (result: Pick<MetadataTitle, 'mediaType' | 'externalIds'>) =>
    keysOf(result.mediaType, result.externalIds)
      .map((key) => byKey.get(key))
      .find((title) => title !== undefined);
};

/** Takes one from each list in turn, so a mixed row starts with every media type. */
const interleave = <T>(lists: readonly (readonly T[])[]): T[] => {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return Array.from({ length: longest }, (_, index) =>
    lists.flatMap((list) => (index < list.length ? [list[index] as T] : [])),
  ).flat();
};

const identity = ({ mediaType, externalIds }: MetadataResult) =>
  `${mediaType}:${Object.entries(externalIds)
    .map(([source, id]) => `${source}=${id ?? ''}`)
    .sort()
    .join(',')}`;

/** Leaves out a title already in the row, which the screen would show twice. */
const unique = (items: readonly MetadataResult[]) => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = identity(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/**
 * One trending, popular and upcoming row across every media type, as the screen keys them by kind,
 * then a row for each library title with suggestions. Rows left empty are dropped.
 */
export const toSections = (
  types: readonly TypeRows[],
  toResult: (title: MetadataTitle) => MetadataResult,
): DiscoverSection[] => {
  const lists = (['trending', 'popular', 'upcoming'] as const).map((kind) => ({
    kind,
    items: unique(
      interleave(
        types.map(({ rows }) =>
          rows.flatMap((row) => (row.kind === kind ? row.titles.map(toResult) : [])),
        ),
      ),
    ),
  }));
  const because = types.flatMap(({ rows, seeds }) =>
    rows.flatMap((row) => {
      if (row.kind !== 'because_you_have') return [];
      const seed = seeds.find((title) => title.title === row.because);
      if (!seed) return [];
      return [
        {
          kind: row.kind,
          titleId: seed.id,
          titleName: seed.title,
          items: unique(row.titles.map(toResult)),
        },
      ];
    }),
  );
  // One row for each library title, should a provider name it twice.
  const once = because.filter(
    (row, index) => because.findIndex(({ titleId }) => titleId === row.titleId) === index,
  );
  return [...lists, ...once].filter((row) => row.items.length > 0);
};
