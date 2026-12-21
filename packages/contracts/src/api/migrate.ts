import { z } from 'zod';
import {
  LanguagePreferenceSchema,
  MediaTypeSchema,
  NonEmptyStringSchema,
  UrlSchema,
} from '../domain/index.js';
import { SecretSchema } from './common.js';
import { defineRoute } from './route.js';

export const ArrAppSchema = z.enum(['radarr', 'sonarr', 'prowlarr']);
export type ArrApp = z.infer<typeof ArrAppSchema>;

/** Where one app is. The key is used for this request only, and never saved or logged. */
export const ArrConnectionSchema = z.strictObject({
  app: ArrAppSchema,
  baseUrl: UrlSchema,
  apiKey: SecretSchema,
});
export type ArrConnection = z.infer<typeof ArrConnectionSchema>;

/**
 * The apps to read, at most one of each. `folderMappings` turns a path the apps use into the path
 * this server sees, by its start; a path that matches none stays as it is. `recordFiles` records
 * the files the apps already have as downloaded, without moving or renaming them.
 */
export const ArrImportRequestSchema = z.strictObject({
  connections: z
    .array(ArrConnectionSchema)
    .min(1)
    .refine((list) => new Set(list.map(({ app }) => app)).size === list.length, {
      error: 'each app at most once',
    }),
  folderMappings: z
    .array(z.strictObject({ from: NonEmptyStringSchema, to: NonEmptyStringSchema }))
    .optional(),
  recordFiles: z.boolean().optional(),
});
export type ArrImportRequest = z.infer<typeof ArrImportRequestSchema>;

/** Whether something would be added, would update what is here, or is skipped, and why. */
export const ArrImportItemSchema = z.strictObject({
  name: NonEmptyStringSchema,
  action: z.enum(['add', 'update', 'skip']),
  reason: NonEmptyStringSchema.optional(),
});
export type ArrImportItem = z.infer<typeof ArrImportItemSchema>;

/** What an import would do, found by reading the apps without changing anything anywhere. */
export const ArrImportPreviewSchema = z.strictObject({
  sources: z.array(
    z.strictObject({
      app: ArrAppSchema,
      ok: z.boolean(),
      message: NonEmptyStringSchema.optional(),
    }),
  ),
  titles: z.array(
    ArrImportItemSchema.extend({
      app: ArrAppSchema,
      year: z.number().int().optional(),
      mediaType: MediaTypeSchema,
      languagePreference: LanguagePreferenceSchema.optional(),
    }),
  ),
  indexers: z.array(ArrImportItemSchema),
  qualityProfiles: z.array(ArrImportItemSchema),
  mediaFolders: z.array(ArrImportItemSchema.extend({ mediaType: MediaTypeSchema })),
  // One entry per title with files.
  files: z.array(ArrImportItemSchema),
});
export type ArrImportPreview = z.infer<typeof ArrImportPreviewSchema>;

export const ArrImportCountsSchema = z.strictObject({
  titles: z.number().int().min(0),
  indexers: z.number().int().min(0),
  qualityProfiles: z.number().int().min(0),
  mediaFolders: z.number().int().min(0),
  files: z.number().int().min(0),
});

export const ArrImportResultSchema = z.strictObject({
  added: ArrImportCountsSchema,
  updated: ArrImportCountsSchema,
  // What the dry run said it would do but couldn't, with why.
  failed: z.array(ArrImportItemSchema),
});
export type ArrImportResult = z.infer<typeof ArrImportResultSchema>;

export const migrateRoutes = {
  arrDryRun: defineRoute({
    method: 'POST',
    path: '/api/migrate/arr/dry-run',
    summary: 'Read Radarr, Sonarr and Prowlarr and say what an import would do, changing nothing',
    auth: 'device',
    body: ArrImportRequestSchema,
    responses: { 200: ArrImportPreviewSchema },
  }),
  arrImport: defineRoute({
    method: 'POST',
    path: '/api/migrate/arr/import',
    // Only ever reads from the apps. Running it again updates what it imported before.
    summary: 'Import what a dry run shows from Radarr, Sonarr and Prowlarr',
    auth: 'device',
    body: ArrImportRequestSchema,
    responses: { 200: ArrImportResultSchema },
    errors: [409],
  }),
};
