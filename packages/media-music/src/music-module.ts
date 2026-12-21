import type { LibraryItem, MediaTypeModule, MetadataProvider } from '@arrhub/contracts';
import { musicReleaseParser } from '@arrhub/parser';
import type { MusicAlbumSource } from './album.js';
import { selectMusicFiles } from './files.js';
import { matchMusicRelease } from './match.js';
import { buildMusicPath } from './naming.js';
import { buildMusicQueries } from './queries.js';

export interface MusicModuleOptions {
  /** MusicBrainz. */
  metadata: MetadataProvider;
  /**
   * Each album's artist and its tracks' discs, read at each call. Without it, albums are searched
   * and matched by their titles alone, and every track is on disc 1.
   */
  albums?: MusicAlbumSource;
}

/** Everything specific to music: the Lidarr part, on the same core as films and series. */
export function createMusicModule({ metadata, albums }: MusicModuleOptions): MediaTypeModule {
  const factsOf = (item: LibraryItem) => albums?.get(item.title.id);
  return {
    id: 'music',
    metadata,
    parser: musicReleaseParser,
    buildQueries: (item) => buildMusicQueries(item, factsOf(item)),
    matchRelease: (release, item) => matchMusicRelease(release, item, factsOf(item)),
    selectFiles: (files, item) => selectMusicFiles(files, item, factsOf(item)),
    buildPath: (request) => buildMusicPath(request, factsOf(request.item)),
  };
}
