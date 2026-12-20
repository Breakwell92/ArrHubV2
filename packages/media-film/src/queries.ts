import type { ExternalIds, IndexerQuery, LibraryItem, SearchScope } from '@arrhub/contracts';
import { cleanFilmTitle } from './clean-title.js';

/** Other names searched after the main one, at most. TMDB can list dozens. */
const MAX_OTHER_TITLES = 3;

/**
 * The main title with the year and ids first, so an indexer that can search by IMDb or TMDB id does.
 * Then the original title and alternative titles, by name and year only.
 */
export function buildFilmQueries(item: LibraryItem, scope: SearchScope): IndexerQuery[] {
  if (scope.kind !== 'title') return [];
  const { title, year, originalTitle, alternativeTitles, externalIds } = item.title;
  const ids: ExternalIds = {
    ...(externalIds.imdb !== undefined && { imdb: externalIds.imdb }),
    ...(externalIds.tmdb !== undefined && { tmdb: externalIds.tmdb }),
  };
  const withYear = year === undefined ? {} : { year };
  const queries: IndexerQuery[] = [
    {
      mediaType: 'film',
      kind: 'film',
      title,
      ...withYear,
      ...(Object.keys(ids).length > 0 && { externalIds: ids }),
    },
  ];

  const seen = new Set([cleanFilmTitle(title)]);
  for (const other of [originalTitle, ...alternativeTitles]) {
    if (queries.length > MAX_OTHER_TITLES) break;
    if (other === undefined) continue;
    const clean = cleanFilmTitle(other);
    if (clean === '' || seen.has(clean)) continue;
    seen.add(clean);
    queries.push({ mediaType: 'film', kind: 'film', title: other, ...withYear });
  }
  return queries;
}
