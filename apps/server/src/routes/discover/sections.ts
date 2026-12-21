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
