import { z } from 'zod';
import {
  DownloadItemIdSchema,
  IndexerHealthSchema,
  IsoDateTimeSchema,
  MediaFileIdSchema,
  MediaTypeSchema,
  NonEmptyStringSchema,
  TitleIdSchema,
} from '../domain/index.js';
import { listQuery, pageOf } from './common.js';
import { defineRoute } from './route.js';
import { DiskSpaceSchema } from './settings.js';

/** One indexer's health, with how its recent searches and tests went. */
export const IndexerHealthEntrySchema = IndexerHealthSchema.extend({
  name: NonEmptyStringSchema,
  enabled: z.boolean(),
  // The recent searches and tests since the server started.
  attempts: z.number().int().min(0),
  // Of those attempts, from 0 to 1. Absent with none.
  successRate: z.number().min(0).max(1).optional(),
  // Of the answers among them. Absent with none.
  averageResponseMs: z.number().int().min(0).optional(),
  // After repeated failures, searches skip the indexer until then. A test still reaches it.
  backedOffUntil: IsoDateTimeSchema.optional(),
});
export type IndexerHealthEntry = z.infer<typeof IndexerHealthEntrySchema>;

export const DiskRoleSchema = z.enum(['media', 'downloads', 'data']);
export type DiskRole = z.infer<typeof DiskRoleSchema>;

/** A folder's disk, what the folder is for, and whether it is below the warning threshold. */
export const HealthDiskSchema = DiskSpaceSchema.extend({
  role: DiskRoleSchema,
  low: z.boolean(),
});
export type HealthDisk = z.infer<typeof HealthDiskSchema>;

export const HealthSummarySchema = z.strictObject({
  indexers: z.strictObject({
    total: z.number().int().min(0),
    healthy: z.number().int().min(0),
    failing: z.number().int().min(0),
    // Failing ones that searches skip for now.
    backedOff: z.number().int().min(0),
  }),
  disks: z.array(HealthDiskSchema),
  // From the settings. 0 means disk space warnings are off.
  diskWarningBytes: z.number().int().min(0),
});
export type HealthSummary = z.infer<typeof HealthSummarySchema>;

const suggestionBase = {
  // Stable while the suggestion stands.
  id: NonEmptyStringSchema,
  titleId: TitleIdSchema,
  titleName: NonEmptyStringSchema.optional(),
  // Why it is suggested, in a sentence.
  reason: NonEmptyStringSchema,
  // What removing it would free. A hard-linked file frees nothing until its last link goes.
  reclaimableBytes: z.number().int().min(0),
};

/**
 * Something that could go to free space. Nothing is removed until it is accepted:
 * `seeded_torrent` through `queue.remove` with its `downloadItemId`, and `superseded_file` through
 * `health.removeFile` with its `path`.
 */
export const CleanupSuggestionSchema = z.discriminatedUnion('kind', [
  // An imported torrent that is past the seeding target, or has stopped seeding.
  z.strictObject({
    kind: z.literal('seeded_torrent'),
    ...suggestionBase,
    downloadItemId: DownloadItemIdSchema,
    torrentName: NonEmptyStringSchema,
    ratio: z.number().min(0).optional(),
    seedingSeconds: z.number().int().min(0).optional(),
  }),
  // A library file a later import replaced, still on disk because removing it failed.
  z.strictObject({
    kind: z.literal('superseded_file'),
    ...suggestionBase,
    path: NonEmptyStringSchema,
    replacedAt: IsoDateTimeSchema,
  }),
]);
export type CleanupSuggestion = z.infer<typeof CleanupSuggestionSchema>;

export const CleanupListSchema = z.strictObject({
  items: z.array(CleanupSuggestionSchema),
  reclaimableBytes: z.number().int().min(0),
  // What couldn't be checked, such as torrents when qBittorrent didn't answer.
  warnings: z.array(NonEmptyStringSchema),
});
export type CleanupList = z.infer<typeof CleanupListSchema>;

export const RemoveFileSchema = z.strictObject({
  path: NonEmptyStringSchema,
  // Without a recycle folder the file is deleted for good, so the request must say so.
  deletePermanently: z.boolean().optional(),
});

export const RemovedFileSchema = z.strictObject({
  path: NonEmptyStringSchema,
  outcome: z.enum(['recycled', 'deleted']),
  // Where a recycled file went.
  recycledTo: NonEmptyStringSchema.optional(),
  freedBytes: z.number().int().min(0),
});
export type RemovedFile = z.infer<typeof RemovedFileSchema>;

/** A file in the library, for choosing what to delete by age. */
export const LibraryFileSchema = z.strictObject({
  id: MediaFileIdSchema,
  titleId: TitleIdSchema,
  titleName: NonEmptyStringSchema.optional(),
  mediaType: MediaTypeSchema,
  path: NonEmptyStringSchema,
  // When the file was created on the disk, which can be long before ArrHub knew of it.
  createdAt: IsoDateTimeSchema,
  sizeBytes: z.number().int().min(0),
  // What deleting it would free: nothing while a torrent still shares its data.
  reclaimableBytes: z.number().int().min(0),
});
export type LibraryFile = z.infer<typeof LibraryFileSchema>;

export const DeleteLibraryFilesSchema = z.strictObject({
  fileIds: z.array(MediaFileIdSchema).min(1).max(200),
  // There is no recycle folder, so the request must say it knows.
  deletePermanently: z.literal(true),
});

/** Each file goes on its own, so some can fail while the rest are deleted. */
export const DeletedLibraryFilesSchema = z.strictObject({
  deleted: z.array(MediaFileIdSchema),
  failed: z.array(z.strictObject({ id: MediaFileIdSchema, message: NonEmptyStringSchema })),
  freedBytes: z.number().int().min(0),
});
export type DeletedLibraryFiles = z.infer<typeof DeletedLibraryFilesSchema>;

export const healthRoutes = {
  summary: defineRoute({
    method: 'GET',
    path: '/api/health/summary',
    summary: 'Get indexer health and disk space at a glance',
    auth: 'device',
    responses: { 200: HealthSummarySchema },
  }),
  indexers: defineRoute({
    method: 'GET',
    path: '/api/health/indexers',
    summary: "List each indexer's success rate, response time, last error and backoff",
    auth: 'device',
    responses: { 200: z.strictObject({ items: z.array(IndexerHealthEntrySchema) }) },
  }),
  cleanup: defineRoute({
    method: 'GET',
    path: '/api/health/cleanup',
    summary: 'Suggest what could go to free disk space. Nothing is removed',
    auth: 'device',
    responses: { 200: CleanupListSchema },
  }),
  removeFile: defineRoute({
    method: 'POST',
    path: '/api/health/cleanup/remove-file',
    summary:
      'Remove a library file a later import replaced: to the recycle folder, or for good when confirmed',
    auth: 'device',
    body: RemoveFileSchema,
    responses: { 200: RemovedFileSchema },
    errors: [404],
  }),
  libraryFiles: defineRoute({
    method: 'GET',
    path: '/api/health/cleanup/library-files',
    summary: 'List the files in the library by when they were created, the oldest first',
    auth: 'device',
    query: listQuery(['createdAt'], 'createdAt', {}),
    responses: { 200: pageOf(LibraryFileSchema) },
  }),
  deleteLibraryFiles: defineRoute({
    method: 'POST',
    path: '/api/health/cleanup/delete-library-files',
    summary:
      'Delete library files for good. Their titles stay, and are no longer looked for without them',
    auth: 'device',
    body: DeleteLibraryFilesSchema,
    responses: { 200: DeletedLibraryFilesSchema },
  }),
};
