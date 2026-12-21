import type {
  LibraryImportMediaType,
  LibraryImportRequest,
  LibraryImportResult,
  MetadataResult,
  UnmappedFolders,
} from '@arrhub/contracts';
import { api } from '@/api';

export type {
  LibraryImportMediaType,
  LibraryImportRequest,
  LibraryImportResult,
  MetadataResult,
  UnmappedFolder,
  UnmappedFolders,
} from '@arrhub/contracts';

export const libraryImportTypes = [
  'film',
  'series',
  'anime',
] as const satisfies readonly LibraryImportMediaType[];

export const typeNames: Record<LibraryImportMediaType, string> = {
  film: 'Films',
  series: 'Series',
  anime: 'Anime',
};

export interface LibraryImportApi {
  /** Folders in the type's library folder that no title holds, each with its best match. */
  unmapped: (mediaType: LibraryImportMediaType) => Promise<UnmappedFolders>;
  /** Adds the folders as titles. Their files stay where they are. */
  add: (request: LibraryImportRequest) => Promise<LibraryImportResult>;
  /** Other matches for a folder, from the same search as adding a title. */
  search: (query: string, mediaType: LibraryImportMediaType) => Promise<MetadataResult[]>;
}

// An object, so tests can replace one call.
export const libraryImportApi: LibraryImportApi = {
  unmapped: (mediaType) => api.libraryImport.unmapped({ query: { mediaType } }),
  add: (body) => api.libraryImport.import({ body }),
  search: async (query, mediaType) =>
    (await api.metadata.search({ query: { query, mediaType } })).results,
};

/** A match as one line, such as "Apex (2026)". */
export const matchLabel = ({ title, year }: Pick<MetadataResult, 'title' | 'year'>): string =>
  year === undefined ? title : `${title} (${String(year)})`;
