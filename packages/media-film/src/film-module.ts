import type { MediaTypeModule, MetadataProvider } from '@arrhub/contracts';
import { filmReleaseParser } from '@arrhub/parser';
import { selectFilmFiles } from './files.js';
import { matchFilmRelease } from './match.js';
import { buildFilmFolder, buildFilmPath, defaultFilmNaming } from './naming.js';
import type { FilmNaming } from './naming.js';
import { buildFilmQueries } from './queries.js';

export interface FilmModuleOptions {
  /** TMDB, for films. */
  metadata: MetadataProvider;
  /** Radarr's default format when left out. */
  naming?: FilmNaming;
}

/** Everything specific to films: the Radarr part. */
export function createFilmModule({
  metadata,
  naming = defaultFilmNaming,
}: FilmModuleOptions): MediaTypeModule {
  return {
    id: 'film',
    metadata,
    parser: filmReleaseParser,
    buildQueries: buildFilmQueries,
    matchRelease: matchFilmRelease,
    selectFiles: selectFilmFiles,
    buildPath: (request) => buildFilmPath(request, naming),
    buildFolder: (request) => buildFilmFolder(request, naming),
  };
}
