import type {
  DiscoverRow,
  DiscoverSection,
  MetadataResult,
  MetadataTitle,
  Title,
} from '@arrhub/contracts';
import { interleave, unique } from '../metadata-result.js';

/** One media type's rows, and the library titles its "Because you have" rows were asked for. */
export interface TypeRows {
  rows: readonly DiscoverRow[];
  seeds: readonly Pick<Title, 'id' | 'title'>[];
}

/**
 * One trending, popular and upcoming row across every media type, as the screen keys them by kind,
 * then a row for each library title with suggestions, then one for each genre by name. Rows left
 * empty are dropped.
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
  // A row for each genre, with every media type whose provider names it the same.
  const byGenre = new Map<string, MetadataTitle[][]>();
  for (const { rows } of types) {
    for (const row of rows) {
      if (row.kind !== 'genre') continue;
      byGenre.set(row.genre, [...(byGenre.get(row.genre) ?? []), [...row.titles]]);
    }
  }
  const genres = [...byGenre]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([genre, titles]) => ({
      kind: 'genre' as const,
      genre,
      // No overviews: the screen doesn't show them, and these rows hold hundreds of titles.
      items: unique(interleave(titles).map((title) => toResult({ ...title, overview: undefined }))),
    }));
  return [...lists, ...once, ...genres].filter((row) => row.items.length > 0);
};
