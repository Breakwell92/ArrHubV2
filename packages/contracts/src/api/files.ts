import { z } from 'zod';
import {
  IsoDateTimeSchema,
  LanguageCodeSchema,
  MediaFileIdSchema,
  MediaFileSchema,
  NonEmptyStringSchema,
  SeasonIdSchema,
} from '../domain/index.js';
import { ServerPathSchema } from './common.js';
import { defineRoute } from './route.js';

const trackSchema = z.strictObject({
  // The stream's index in the file.
  index: z.number().int().min(0),
  codec: NonEmptyStringSchema,
  language: LanguageCodeSchema.optional(),
  title: NonEmptyStringSchema.optional(),
});

export const MediaInfoSchema = z.strictObject({
  container: NonEmptyStringSchema,
  durationSeconds: z.number().min(0),
  video: z
    .strictObject({
      codec: NonEmptyStringSchema,
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    })
    .optional(),
  audio: z.array(trackSchema.extend({ channels: z.number().int().positive() })),
  subtitles: z.array(trackSchema),
  // Why a browser can't play it, such as "DTS audio". Absent when it can.
  notPlayableReason: NonEmptyStringSchema.optional(),
});
export type MediaInfo = z.infer<typeof MediaInfoSchema>;

/**
 * Signed links to one file. They stop working at `expiresAt`, or when the device is revoked. Ask
 * for new ones and send the same Range to carry on.
 */
export const FileLinksSchema = MediaFileSchema.pick({
  id: true,
  episodeIds: true,
  sizeBytes: true,
}).extend({
  fileName: NonEmptyStringSchema,
  streamUrl: ServerPathSchema,
  downloadUrl: ServerPathSchema,
  expiresAt: IsoDateTimeSchema,
});
export type FileLinks = z.infer<typeof FileLinksSchema>;

const params = z.strictObject({ fileId: MediaFileIdSchema });
const signature = z.strictObject({ signature: NonEmptyStringSchema });
// 206 answers a Range header, so playback can seek and downloads can resume.
const bytes = { contentType: 'application/octet-stream' } as const;

export const fileRoutes = {
  info: defineRoute({
    method: 'GET',
    path: '/api/files/:fileId/info',
    summary: "Get a file's tracks, and whether a browser can play it",
    auth: 'device',
    params,
    responses: { 200: MediaInfoSchema },
    errors: [404],
  }),
  createLinks: defineRoute({
    method: 'POST',
    path: '/api/files/:fileId/links',
    summary: 'Create short-lived links that play or download a file',
    auth: 'device',
    params,
    responses: { 201: FileLinksSchema },
    errors: [404],
  }),
  createSeasonLinks: defineRoute({
    method: 'POST',
    path: '/api/files/seasons/:seasonId/links',
    summary: "Create short-lived links for a season's files, in episode order",
    auth: 'device',
    params: z.strictObject({ seasonId: SeasonIdSchema }),
    responses: { 201: z.strictObject({ files: z.array(FileLinksSchema) }) },
    errors: [404],
  }),
  stream: defineRoute({
    method: 'GET',
    path: '/api/files/:fileId/stream',
    summary: 'Play a file. Supports Range',
    auth: 'signed',
    params,
    query: signature,
    responses: { 200: bytes, 206: bytes },
    errors: [404, 416],
  }),
  download: defineRoute({
    method: 'GET',
    path: '/api/files/:fileId/download',
    summary: 'Save a file, named by Content-Disposition. Supports Range',
    auth: 'signed',
    params,
    query: signature,
    responses: { 200: bytes, 206: bytes },
    errors: [404, 416],
  }),
};
