import { z } from 'zod';
import { ExternalIdsSchema, NonEmptyStringSchema, TitleIdSchema } from '../domain/index.js';
import { MetadataResultSchema } from './metadata.js';
import { defineRoute } from './route.js';

/** The media types whose library folders hold one folder per title. */
export const LibraryImportMediaTypeSchema = z.enum(['film', 'series', 'anime']);
export type LibraryImportMediaType = z.infer<typeof LibraryImportMediaTypeSchema>;

/**
 * A folder directly inside a media folder that holds no file of any title. `title` and `year` are
 * read from its name, and `match` is the metadata search's best answer for them, if any.
 */
export const UnmappedFolderSchema = z.strictObject({
  path: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  title: NonEmptyStringSchema.optional(),
  year: z.number().int().optional(),
  videoFiles: z.number().int().min(0),
  sizeBytes: z.number().int().min(0),
  match: MetadataResultSchema.optional(),
});
export type UnmappedFolder = z.infer<typeof UnmappedFolderSchema>;

/** `mediaFolder` is absent while the media type has no library folder. */
export const UnmappedFoldersSchema = z.strictObject({
  mediaFolder: NonEmptyStringSchema.optional(),
  folders: z.array(UnmappedFolderSchema),
});
export type UnmappedFolders = z.infer<typeof UnmappedFoldersSchema>;

/** Each folder to add, as the title `externalIds` names. Monitored unless `monitored` is false. */
export const LibraryImportRequestSchema = z.strictObject({
  mediaType: LibraryImportMediaTypeSchema,
  folders: z
    .array(
      z.strictObject({
        path: NonEmptyStringSchema,
        externalIds: ExternalIdsSchema,
        monitored: z.boolean().optional(),
      }),
    )
    .min(1),
});
export type LibraryImportRequest = z.infer<typeof LibraryImportRequestSchema>;

/**
 * What happened to each folder. `filesSkipped` counts video files whose episode couldn't be read
 * from their names, or that the title has no episode for. They stay on disk either way.
 */
export const LibraryImportResultSchema = z.strictObject({
  results: z.array(
    z.strictObject({
      path: NonEmptyStringSchema,
      status: z.enum(['added', 'failed']),
      titleId: TitleIdSchema.optional(),
      filesRecorded: z.number().int().min(0),
      filesSkipped: z.number().int().min(0),
      reason: NonEmptyStringSchema.optional(),
    }),
  ),
});
export type LibraryImportResult = z.infer<typeof LibraryImportResultSchema>;

export const libraryImportRoutes = {
  unmapped: defineRoute({
    method: 'GET',
    path: '/api/library-folders/unmapped',
    summary: "List folders in a media type's library folder that no title holds, with a match each",
    auth: 'device',
    query: z.strictObject({ mediaType: LibraryImportMediaTypeSchema }),
    responses: { 200: UnmappedFoldersSchema },
  }),
  import: defineRoute({
    method: 'POST',
    path: '/api/library-folders/import',
    // Never moves, renames or deletes a file.
    summary: 'Add folders already in the library as titles, recording their files where they are',
    auth: 'device',
    body: LibraryImportRequestSchema,
    responses: { 200: LibraryImportResultSchema },
  }),
};
