import type { MediaTypeModule, MetadataProvider } from '@arrhub/contracts';
import { buildSeriesPath } from '@arrhub/media-series';
import type { SeriesNaming } from '@arrhub/media-series';
import { animeReleaseParser } from '@arrhub/parser';
import { matchAnimeRelease, selectAnimeFiles } from './match.js';
import { defaultAnimeNaming } from './naming.js';
import { buildAnimeQueries } from './queries.js';

export interface AnimeModuleOptions {
  /** AniList. */
  metadata: MetadataProvider;
  /** Sonarr's anime format with absolute numbers when left out. */
  naming?: SeriesNaming;
}

/** Everything specific to anime: the series module's pieces with AniList and absolute numbers. */
export function createAnimeModule({
  metadata,
  naming = defaultAnimeNaming,
}: AnimeModuleOptions): MediaTypeModule {
  return {
    id: 'anime',
    metadata,
    parser: animeReleaseParser,
    buildQueries: buildAnimeQueries,
    matchRelease: matchAnimeRelease,
    selectFiles: selectAnimeFiles,
    buildPath: (request) => buildSeriesPath(request, naming, 'anime'),
  };
}
