import { z } from 'zod';
import {
  FileHashSchema,
  InfoHashSchema,
  IsoDateTimeSchema,
  NonEmptyStringSchema,
  UrlSchema,
} from './common.js';
import {
  BlocklistEntryIdSchema,
  DownloadItemIdSchema,
  GrabIdSchema,
  ImportResultIdSchema,
  IndexerIdSchema,
  ReleaseIdSchema,
  ReleasePickIdSchema,
  TitleIdSchema,
} from './ids.js';
import { LanguageVerdictSchema } from './language.js';

export const GrabStatusSchema = z.enum(['pending', 'sent', 'failed', 'grabbed']);
export type GrabStatus = z.infer<typeof GrabStatusSchema>;

export const GrabSchema = z
  .strictObject({
    id: GrabIdSchema,
    titleId: TitleIdSchema,
    releaseId: ReleaseIdSchema,
    releasePickId: ReleasePickIdSchema.optional(),
    torrentUrl: UrlSchema.optional(),
    magnetUri: z.string().startsWith('magnet:?').optional(),
    infoHash: InfoHashSchema.optional(),
    status: GrabStatusSchema,
    error: z.string().min(1).optional(),
    verdict: LanguageVerdictSchema.optional(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .superRefine((value, ctx) => {
    if (value.torrentUrl === undefined && value.magnetUri === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a grab requires a torrentUrl or a magnetUri',
      });
    }
  });
export type Grab = z.infer<typeof GrabSchema>;

// `queued` waits for a download slot in the client, and starts by itself when its turn comes.
export const DownloadItemStatusSchema = z.enum([
  'queued',
  'downloading',
  'seeding',
  'paused',
  'stalled',
  'checking',
  'error',
  'complete',
  'imported',
]);
export type DownloadItemStatus = z.infer<typeof DownloadItemStatusSchema>;

export const DownloadItemSchema = z
  .strictObject({
    id: DownloadItemIdSchema,
    grabId: GrabIdSchema,
    titleId: TitleIdSchema,
    releaseId: ReleaseIdSchema,
    infoHash: InfoHashSchema,
    torrentName: NonEmptyStringSchema,
    sizeBytes: z.number().int().min(0),
    downloadedBytes: z.number().int().min(0),
    progress: z.number().min(0).max(1),
    seeders: z.number().int().min(0).optional(),
    leechers: z.number().int().min(0).optional(),
    status: DownloadItemStatusSchema,
    downloadPath: z.string().min(1).optional(),
    error: z.string().min(1).optional(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .superRefine((value, ctx) => {
    if (value.downloadedBytes > value.sizeBytes) {
      ctx.addIssue({
        code: 'custom',
        path: ['downloadedBytes'],
        message: 'downloadedBytes must not exceed sizeBytes',
      });
    }
  });
export type DownloadItem = z.infer<typeof DownloadItemSchema>;

export const ImportStatusSchema = z.enum([
  'imported',
  'skipped',
  'failed',
  'duplicate',
  'rejected',
]);
export type ImportStatus = z.infer<typeof ImportStatusSchema>;

export const ImportedFileSchema = z.strictObject({
  sourcePath: NonEmptyStringSchema,
  destinationPath: NonEmptyStringSchema,
  sizeBytes: z.number().int().min(0),
  hash: FileHashSchema.optional(),
});
export type ImportedFile = z.infer<typeof ImportedFileSchema>;

export const ImportResultSchema = z
  .strictObject({
    id: ImportResultIdSchema,
    downloadItemId: DownloadItemIdSchema,
    grabId: GrabIdSchema.optional(),
    titleId: TitleIdSchema,
    status: ImportStatusSchema,
    files: z.array(ImportedFileSchema),
    verdict: LanguageVerdictSchema.optional(),
    error: z.string().min(1).optional(),
    createdAt: IsoDateTimeSchema,
  })
  .superRefine((value, ctx) => {
    if (value.status === 'imported' && value.files.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['files'],
        message: 'an imported result must list at least one file',
      });
    }
    if (value.status === 'failed' && value.error === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['error'],
        message: 'a failed import must record an error',
      });
    }
  });
export type ImportResult = z.infer<typeof ImportResultSchema>;

export const BlocklistReasonSchema = z.enum([
  'bad_language',
  'corrupt',
  'wrong_release',
  'duplicate',
  'no_seeds',
  'manual',
  'other',
]);
export type BlocklistReason = z.infer<typeof BlocklistReasonSchema>;

export const BlocklistEntrySchema = z.strictObject({
  id: BlocklistEntryIdSchema,
  releaseId: ReleaseIdSchema.optional(),
  releaseName: NonEmptyStringSchema,
  // What it blocks: this torrent, or this name at this indexer, or at any when there is none.
  infoHash: InfoHashSchema.optional(),
  indexerId: IndexerIdSchema.optional(),
  titleId: TitleIdSchema.optional(),
  reason: BlocklistReasonSchema,
  note: z.string().min(1).optional(),
  createdAt: IsoDateTimeSchema,
});
export type BlocklistEntry = z.infer<typeof BlocklistEntrySchema>;
