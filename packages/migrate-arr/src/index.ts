// Read-only import from Radarr, Sonarr and Prowlarr: ArrHub v1's "adopt" mode, in the server.
import type { ArrImportPreview, ArrImportRequest, ArrImportResult } from '@arrhub/contracts';
import type { ArrClientOptions } from './client.js';
import { planImport, previewOf } from './plan.js';
import { readSources } from './read.js';
import { runPlan } from './run.js';
import type { ImportTarget } from './target.js';

export { type ArrClient, ArrRequestError, createArrClient } from './client.js';
export { languagePreference, profileLanguage } from './language.js';
export { inside, mapPath, type FolderMapping } from './paths.js';
export { planImport, previewOf, type Plan } from './plan.js';
export { convertProfile, qualityName, type NewQualityProfile } from './quality.js';
export { readSources, type Sources } from './read.js';
export { runPlan } from './run.js';
export type { ImportTarget, NewIndexer, NewTitle, TargetState, TitleChildren } from './target.js';

const plan = async (request: ArrImportRequest, target: ImportTarget, options: ArrClientOptions) => {
  const recordFiles = request.recordFiles ?? false;
  const sources = await readSources(request.connections, { ...options, recordFiles });
  return planImport(sources, target, {
    folderMappings: request.folderMappings ?? [],
    recordFiles,
  });
};

/** Reads the apps and says what an import would do. Changes nothing, here or there. */
export const dryRun = async (
  request: ArrImportRequest,
  target: ImportTarget,
  options: ArrClientOptions = {},
): Promise<ArrImportPreview> => previewOf(await plan(request, target, options));

/** Reads the apps again and does what the dry run said. Only ever reads from the apps. */
export const runImport = async (
  request: ArrImportRequest,
  target: ImportTarget,
  options: ArrClientOptions = {},
): Promise<ArrImportResult> => runPlan(await plan(request, target, options), target);
