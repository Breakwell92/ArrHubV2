import type {
  ArrApp,
  ArrImportPreview,
  ArrImportRequest,
  ArrImportResult,
} from '@arrhub/contracts';
import { api } from '@/api';

export type {
  ArrApp,
  ArrConnection,
  ArrImportItem,
  ArrImportPreview,
  ArrImportRequest,
  ArrImportResult,
} from '@arrhub/contracts';

export const arrApps = ['radarr', 'sonarr', 'prowlarr'] as const satisfies readonly ArrApp[];

export const arrAppNames: Record<ArrApp, string> = {
  radarr: 'Radarr',
  sonarr: 'Sonarr',
  prowlarr: 'Prowlarr',
};

export interface ArrImportApi {
  /** Reads the apps and says what would be imported. Changes nothing. */
  dryRun: (request: ArrImportRequest) => Promise<ArrImportPreview>;
  /** Imports what the dry run said it would. Still only reads from the apps. */
  run: (request: ArrImportRequest) => Promise<ArrImportResult>;
}

// An object, so tests can replace one call.
export const arrImportApi: ArrImportApi = {
  dryRun: (body) => api.migrate.arrDryRun({ body }),
  run: (body) => api.migrate.arrImport({ body }),
};

/** How many things the import would add or update, in total. */
export const countToImport = (preview: ArrImportPreview): number =>
  [preview.titles, preview.indexers, preview.qualityProfiles, preview.mediaFolders, preview.files]
    .flat()
    .filter(({ action }) => action !== 'skip').length;
