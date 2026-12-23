import { z } from 'zod';
import {
  AttentionItemIdSchema,
  DownloadItemIdSchema,
  ImportResultSchema,
  IndexerHealthSchema,
  LanguageVerdictSchema,
  MediaFileIdSchema,
  NonEmptyStringSchema,
  ReleaseIdSchema,
  ShortlistIdSchema,
  TitleIdSchema,
  TitleRequestIdSchema,
} from '../domain/index.js';
import { AttentionEntrySchema } from './attention.js';
import { CopyIdSchema, CopyStatusSchema } from './files.js';
import { QueueItemSchema } from './queue.js';
import { defineRoute } from './route.js';
import { RequestStatusSchema } from './requests.js';
import { GrabSummarySchema } from './search.js';
import { DiskSpaceSchema } from './settings.js';

const openCount = z.number().int().min(0);

/** The JSON in the data of each server-sent event. Clients ignore types they don't know. */
export const ServerEventSchema = z.discriminatedUnion('type', [
  // Events were missed and can't be replayed. Fetch again whatever is on screen.
  z.strictObject({ type: z.literal('resync') }),
  // Only the downloads that changed or left the queue.
  z.strictObject({
    type: z.literal('queue_progress'),
    items: z.array(QueueItemSchema),
    removed: z.array(DownloadItemIdSchema),
  }),
  z.strictObject({ type: z.literal('grab'), grab: GrabSummarySchema }),
  // Successful or not: see the result's status.
  z.strictObject({ type: z.literal('import_done'), result: ImportResultSchema }),
  // A release was judged, or a file was checked after its download.
  z.strictObject({
    type: z.literal('language_check'),
    titleId: TitleIdSchema,
    releaseId: ReleaseIdSchema.optional(),
    fileId: MediaFileIdSchema.optional(),
    passed: z.boolean(),
    verdict: LanguageVerdictSchema,
  }),
  // openCount is the number of unresolved items, for the nav badge. An open item that is asked
  // again comes again with the same id, refreshed: replace it.
  z.strictObject({ type: z.literal('attention_added'), item: AttentionEntrySchema, openCount }),
  z.strictObject({
    type: z.literal('attention_resolved'),
    attentionItemId: AttentionItemIdSchema,
    openCount,
  }),
  z.strictObject({ type: z.literal('indexer_health'), health: IndexerHealthSchema }),
  z.strictObject({ type: z.literal('disk_space'), disks: z.array(DiskSpaceSchema) }),
  // A newer release of ArrHub is out.
  z.strictObject({ type: z.literal('update_available'), version: NonEmptyStringSchema }),
  // An interactive search has more to get.
  z.strictObject({ type: z.literal('search_progress'), searchId: ShortlistIdSchema }),
  // Someone asked for a title, or got their answer. Get the list for the rest.
  z.strictObject({
    type: z.literal('request_changed'),
    requestId: TitleRequestIdSchema,
    status: RequestStatusSchema,
  }),
  // A smaller copy moved on, finished, failed or was cancelled. Get the copy for its link.
  z.strictObject({
    type: z.literal('copy_progress'),
    fileId: MediaFileIdSchema,
    copyId: CopyIdSchema,
    status: CopyStatusSchema,
    progress: z.number().min(0).max(1),
  }),
]);
export type ServerEvent = z.infer<typeof ServerEventSchema>;

/** After this long without any bytes, a client takes the connection for dead and reconnects. */
export const eventStreamTimeoutMs = 45_000;

/** Send this at least every 15 seconds to keep the connection alive. */
export const eventStreamHeartbeat = ': heartbeat\n\n';

/** Sent first on every connection, so a client that loses it early still knows where it was. */
export const encodeEventId = (id: string): string => `id: ${id}\n\n`;

export const encodeServerEvent = (id: string, event: ServerEvent): string =>
  `id: ${id}\ndata: ${JSON.stringify(event)}\n\n`;

export const eventRoutes = {
  stream: defineRoute({
    method: 'GET',
    path: '/api/events',
    summary: 'Server-sent events. Resumes after the Last-Event-ID header',
    auth: 'device',
    access: 'member',
    responses: { 200: { contentType: 'text/event-stream', schema: ServerEventSchema } },
  }),
};
