import type { MediaTypeModule, MetadataProvider } from '@arrhub/contracts';
import { seriesReleaseParser } from '@arrhub/parser';
import { selectEpisodeFiles } from './files.js';
import { matchSeriesRelease } from './match.js';
import { buildSeriesFolder, buildSeriesPath, defaultSeriesNaming } from './naming.js';
import type { SeriesNaming } from './naming.js';
import { buildSeriesQueries } from './queries.js';

export interface SeriesModuleOptions {
  /** TMDB, for TV. */
  metadata: MetadataProvider;
  /** Sonarr's default format when left out. */
  naming?: SeriesNaming;
}

/** Everything specific to live-action series: the Sonarr part. */
export function createSeriesModule({
  metadata,
  naming = defaultSeriesNaming,
}: SeriesModuleOptions): MediaTypeModule {
  return {
    id: 'series',
    metadata,
    parser: seriesReleaseParser,
    buildQueries: (item, scope) => buildSeriesQueries(item, scope),
    matchRelease: matchSeriesRelease,
    selectFiles: (files, item) => selectEpisodeFiles(files, item),
    // A release named by air date is a daily show's.
    buildPath: (request) =>
      buildSeriesPath(
        request,
        naming,
        request.release.airDate === undefined ? 'standard' : 'daily',
      ),
    buildFolder: (request) => buildSeriesFolder(request, naming),
  };
}
