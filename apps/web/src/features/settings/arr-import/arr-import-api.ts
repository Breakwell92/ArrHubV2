import type { MediaType } from '@arrhub/contracts';

/*
 * The contract has no routes for importing from Radarr, Sonarr and Prowlarr yet, so this page
 * talks to this small interface instead of `api`. Once the contract has the routes, point
 * `arrImportApi` at them and keep the page. The shapes here are what the page needs, as a
 * proposal for that contract ticket.
 */

export const arrApps = ['radarr', 'sonarr', 'prowlarr'] as const;
export type ArrApp = (typeof arrApps)[number];

export const arrAppNames: Record<ArrApp, string> = {
  radarr: 'Radarr',
  sonarr: 'Sonarr',
  prowlarr: 'Prowlarr',
};

/** Where one app is. The key is only used for this import, and never saved. */
export interface ArrConnection {
  app: ArrApp;
  baseUrl: string;
  apiKey: string;
}

/** Whether something would be added, or why not. */
export interface ArrImportItem {
  name: string;
  action: 'add' | 'skip';
  reason?: string;
}

/** What an import would do, found without changing anything here or there. */
export interface ArrImportPreview {
  sources: { app: ArrApp; ok: boolean; message?: string }[];
  titles: (ArrImportItem & { app: ArrApp; year?: number; mediaType: MediaType })[];
  indexers: ArrImportItem[];
  qualityProfiles: ArrImportItem[];
  mediaFolders: (ArrImportItem & { mediaType: MediaType })[];
}

export interface ArrImportResult {
  added: { titles: number; indexers: number; qualityProfiles: number; mediaFolders: number };
}

export interface ArrImportApi {
  /** Reads the apps and says what would be imported. Changes nothing. */
  dryRun: (connections: ArrConnection[]) => Promise<ArrImportPreview>;
  /** Imports what the dry run said it would. Still only reads from the apps. */
  run: (connections: ArrConnection[]) => Promise<ArrImportResult>;
}

/** Thrown while the server has no import routes. */
export class ImportNotAvailableError extends Error {
  override readonly name = 'ImportNotAvailableError';

  constructor() {
    super("This server can't import from Radarr, Sonarr or Prowlarr yet.");
  }
}

const notAvailable = () => Promise.reject(new ImportNotAvailableError());

export const arrImportApi: ArrImportApi = { dryRun: notAvailable, run: notAvailable };

/** How many things the import would add, in total. */
export const countToAdd = (preview: ArrImportPreview): number =>
  [preview.titles, preview.indexers, preview.qualityProfiles, preview.mediaFolders]
    .flat()
    .filter(({ action }) => action === 'add').length;
