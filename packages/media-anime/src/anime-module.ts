import type { MediaTypeModule, MetadataProvider } from '@arrhub/contracts';
import { buildSeriesFolder, buildSeriesPath } from '@arrhub/media-series';
import type { SeriesNaming } from '@arrhub/media-series';
import { animeReleaseParser } from '@arrhub/parser';
import type { AnimeMappingSource } from './mapping/store.js';
import { matchAnimeRelease, selectAnimeFiles } from './matcher/match.js';
import { defaultAnimeNaming } from './naming.js';
import { buildAnimeQueries } from './queries.js';

export interface AnimeModuleOptions {
  /** AniList. */
  metadata: MetadataProvider;
  /** Sonarr's anime format with absolute numbers when left out. */
  naming?: SeriesNaming;
  /**
   * The community mapping to TVDB numbering, read at each call since it is refreshed. Without it,
   * or before there is one, releases are read with the simple offset.
   */
  mapping?: AnimeMappingSource;
}

/**
 * Everything specific to anime: the series module's pieces with AniList and absolute numbers.
 * Files are named by the episodes' stored numbers, which the mapping placed at TVDB's seasons.
 */
export function createAnimeModule({
  metadata,
  naming = defaultAnimeNaming,
  mapping,
}: AnimeModuleOptions): MediaTypeModule {
  return {
    id: 'anime',
    metadata,
    parser: animeReleaseParser,
    buildQueries: buildAnimeQueries,
    matchRelease: (release, item) => matchAnimeRelease(release, item, mapping?.current()),
    selectFiles: (files, item) => selectAnimeFiles(files, item, mapping?.current()),
    buildPath: (request) => buildSeriesPath(request, naming, 'anime'),
    buildFolder: (request) => buildSeriesFolder(request, naming),
  };
}
