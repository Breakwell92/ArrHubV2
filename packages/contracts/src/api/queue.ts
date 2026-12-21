import { z } from 'zod';
import {
  BlocklistEntryIdSchema,
  BlocklistEntrySchema,
  BlocklistReasonSchema,
  DownloadItemIdSchema,
  DownloadItemSchema,
  DownloadItemStatusSchema,
  HistoryEventSchema,
  HistoryEventTypeSchema,
  ImportResultSchema,
  NonEmptyStringSchema,
  ReleasePickSchema,
  TitleIdSchema,
} from '../domain/index.js';
import { listQuery, manyOf, pageOf, queryBoolean } from './common.js';
import { defineRoute } from './route.js';

export const QueueItemSchema = DownloadItemSchema.safeExtend({
  titleName: NonEmptyStringSchema,
  downloadBytesPerSecond: z.number().int().min(0),
  // Absent when it can't be told, such as when stalled.
  etaSeconds: z.number().int().min(0).optional(),
  // Absent until the import ends. Its verdict is the language check on the file.
  importResult: ImportResultSchema.optional(),
  // Who picked the release and why, such as the AI's one-line reason. Absent when not recorded.
  pick: ReleasePickSchema.pick({ pickedBy: true, reason: true }).optional(),
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

export const queueRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/queue',
    summary: 'List downloads',
    auth: 'device',
    query: listQuery(['createdAt', 'progress'], '-createdAt', {
      status: manyOf(DownloadItemStatusSchema),
    }),
    responses: { 200: pageOf(QueueItemSchema) },
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/queue/:downloadItemId',
    summary: 'Remove a download and its data, and optionally blocklist it and search again',
    auth: 'device',
    params: z.strictObject({ downloadItemId: DownloadItemIdSchema }),
    query: z.strictObject({ blocklist: queryBoolean(), searchAgain: queryBoolean() }),
    responses: { 204: null },
    errors: [404, 502],
  }),
};

export const HistoryEntrySchema = HistoryEventSchema.extend({ titleName: NonEmptyStringSchema });
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

export const historyRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/history',
    summary: 'List what happened',
    auth: 'device',
    query: listQuery(['createdAt'], '-createdAt', {
      type: manyOf(HistoryEventTypeSchema),
      titleId: TitleIdSchema.optional(),
    }),
    responses: { 200: pageOf(HistoryEntrySchema) },
  }),
};

export const blocklistRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/blocklist',
    summary: 'List releases that are never grabbed again',
    auth: 'device',
    query: listQuery(['createdAt', 'releaseName'], '-createdAt', {
      reason: manyOf(BlocklistReasonSchema),
      titleId: TitleIdSchema.optional(),
    }),
    responses: { 200: pageOf(BlocklistEntrySchema) },
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/blocklist/:blocklistEntryId',
    summary: 'Allow a release again',
    auth: 'device',
    params: z.strictObject({ blocklistEntryId: BlocklistEntryIdSchema }),
    responses: { 204: null },
    errors: [404],
  }),
};
