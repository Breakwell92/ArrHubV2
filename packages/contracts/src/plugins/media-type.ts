import type { Episode, GamePlatform, MediaType, ParsedRelease, Title } from '../domain/index.js';
import type { FileEntry } from './download-client.js';
import type { IndexerQuery } from './indexer.js';
import type { MetadataProvider } from './metadata.js';
import type { ReleaseParser } from './parser.js';

/** A library title with what a module needs to search for it and recognise it. */
export interface LibraryItem {
  title: Title;
  /** Every known episode, not only the wanted ones. Empty for anything without episodes. */
  episodes: readonly Episode[];
  /** The platform wanted, for games. */
  platform?: GamePlatform;
}

/** `title` is the whole film, album, game, or run of a show. */
export type SearchScope =
  | { kind: 'title' }
  | { kind: 'season'; seasonNumber: number }
  | { kind: 'episode'; episode: Episode };

/** `episodes` lists all that the release holds, so a season pack matches each one. */
export type ReleaseMatch =
  { matches: true; episodes: readonly Episode[] } | { matches: false; reason: string };

export interface ImportFile {
  file: FileEntry;
  /** Empty for anything without episodes. */
  episodes: readonly Episode[];
}

export interface NamingRequest extends ImportFile {
  item: LibraryItem;
  release: ParsedRelease;
}

/** Everything specific to one kind of media. Only the metadata provider does any I/O. */
export interface MediaTypeModule {
  readonly id: MediaType;
  readonly metadata: MetadataProvider;
  readonly parser: ReleaseParser;
  /** Best query first. */
  buildQueries(item: LibraryItem, scope: SearchScope): IndexerQuery[];
  matchRelease(release: ParsedRelease, item: LibraryItem): ReleaseMatch;
  /** The files worth keeping, without samples and extras. Works on a torrent's file list too. */
  selectFiles(files: readonly FileEntry[], item: LibraryItem): ImportFile[];
  /** Folder and file name inside the root folder, with `/` between folders. */
  buildPath(request: NamingRequest): string;
  /**
   * The title's folder alone, the part of `buildPath` it starts with, such as `Severance`. When a
   * title keeps its own folder, the importer puts the rest of `buildPath` in that folder instead.
   * Left out by media types without one folder per title.
   */
  buildFolder?(request: NamingRequest): string;
}
