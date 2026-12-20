import type {
  Episode,
  ExternalIds,
  IndexerQuery,
  LibraryItem,
  MediaType,
  SearchScope,
} from '@arrhub/contracts';
import { cleanSeriesTitle } from './clean-title.js';

/** Other names searched after the main one, at most. TMDB can list dozens. */
const MAX_OTHER_TITLES = 3;

export interface SeriesQueryOptions {
  /** Anime passes its own. */
  mediaType?: MediaType;
  /** Also search by absolute number, as `Title 012`, for episodes that have one. */
  absolute?: boolean;
}

/** The main title, then the original and alternative titles that differ once cleaned. */
export const searchNames = (item: LibraryItem): string[] => {
  const { title, originalTitle, alternativeTitles } = item.title;
  const names = [title];
  const seen = new Set([cleanSeriesTitle(title)]);
  for (const other of [originalTitle, ...alternativeTitles]) {
    if (names.length > MAX_OTHER_TITLES) break;
    if (other === undefined) continue;
    const clean = cleanSeriesTitle(other);
    if (clean === '' || seen.has(clean)) continue;
    seen.add(clean);
    names.push(other);
  }
  return names;
};

/** Seasons with a monitored episode, in order. */
const wantedSeasons = (episodes: readonly Episode[]) =>
  [...new Set(episodes.filter((episode) => episode.monitored).map((e) => e.seasonNumber))].sort(
    (a, b) => a - b,
  );

/**
 * Queries for one episode or a season pack, the main title first with the ids, so an indexer that
 * can search by TVDB, IMDb or TMDB id does. A whole series is searched season by season, as Sonarr
 * does, for each season with a monitored episode.
 */
export function buildSeriesQueries(
  item: LibraryItem,
  scope: SearchScope,
  { mediaType = 'series', absolute = false }: SeriesQueryOptions = {},
): IndexerQuery[] {
  const { externalIds } = item.title;
  const ids: ExternalIds = {
    ...(externalIds.tvdb !== undefined && { tvdb: externalIds.tvdb }),
    ...(externalIds.imdb !== undefined && { imdb: externalIds.imdb }),
    ...(externalIds.tmdb !== undefined && { tmdb: externalIds.tmdb }),
  };
  const withIds = Object.keys(ids).length > 0 ? { externalIds: ids } : {};
  const names = searchNames(item);

  const seasonQueries = (season: number, episode?: number): IndexerQuery[] =>
    names.map((title, index) => ({
      mediaType,
      kind: 'episode',
      title,
      season,
      ...(episode !== undefined && { episode }),
      ...(index === 0 && withIds),
    }));

  switch (scope.kind) {
    case 'episode': {
      const { seasonNumber, episodeNumber, absoluteNumber } = scope.episode;
      const queries = seasonQueries(seasonNumber, episodeNumber);
      if (absolute && absoluteNumber !== undefined) {
        const number = String(absoluteNumber).padStart(2, '0');
        queries.push(
          ...names.map((name): IndexerQuery => ({
            mediaType,
            kind: 'text',
            text: `${name} ${number}`,
          })),
        );
      }
      return queries;
    }
    case 'season':
      return seasonQueries(scope.seasonNumber);
    // Nothing when no episode is wanted, since nothing found could match.
    case 'title':
      return wantedSeasons(item.episodes).flatMap((season) => seasonQueries(season));
  }
}
