import type { IndexerQuery, LibraryItem, SearchScope } from '@arrhub/contracts';
import { buildSeriesQueries, searchNames } from '@arrhub/media-series';

const pad = (number: number) => String(number).padStart(2, '0');
const text = (value: string): IndexerQuery => ({ mediaType: 'anime', kind: 'text', text: value });

/**
 * Queries for an anime, by its main title then its romaji, English and synonym titles from
 * AniList. The native title is left out, since releases rarely use it.
 * - an episode: by season and episode, then by absolute number, as `Title 012`, then by its
 *   number within the season when that differs, as `Title 2nd Season 05` names it
 * - a season or the whole anime: by season, then `Title batch`
 * - a film or anything else with one episode: also by title alone
 */
export function buildAnimeQueries(item: LibraryItem, scope: SearchScope): IndexerQuery[] {
  const title = { ...item.title };
  delete title.originalTitle;
  const named = { ...item, title };
  const queries = buildSeriesQueries(named, scope, { mediaType: 'anime', absolute: true });
  const names = searchNames(named);

  if (scope.kind === 'episode') {
    const { episodeNumber, absoluteNumber } = scope.episode;
    if (absoluteNumber !== undefined && absoluteNumber !== episodeNumber) {
      queries.push(...names.map((name) => text(`${name} ${pad(episodeNumber)}`)));
    }
    return queries;
  }
  if (scope.kind === 'title' && !item.episodes.some((episode) => episode.monitored)) return [];
  queries.push(...names.map((name) => text(`${name} batch`)));
  if (item.episodes.length === 1) queries.push(...names.map(text));
  return queries;
}
