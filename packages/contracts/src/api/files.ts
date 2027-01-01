import { z } from 'zod';
import {
  GamePlatformSchema,
  IsoDateTimeSchema,
  LanguageCodeSchema,
  MagnetUriSchema,
  MediaFileIdSchema,
  MediaFileSchema,
  NonEmptyStringSchema,
  SeasonIdSchema,
  TitleIdSchema,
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

/** A signed link that saves a whole album as one ZIP. */
export const AlbumDownloadSchema = FileLinksSchema.pick({
  fileName: true,
  downloadUrl: true,
  expiresAt: true,
}).extend({
  /** The album's files together. The ZIP is a few kilobytes larger. */
  sizeBytes: z.number().int().min(0),
});
export type AlbumDownload = z.infer<typeof AlbumDownloadSchema>;

/**
 * A signed link that saves a game's files for one platform: the file itself when there is one, which
 * can resume, and otherwise all of them as one ZIP, which can't.
 */
export const GameDownloadSchema = AlbumDownloadSchema.extend({
  /** How many files it saves. More than one makes a ZIP. */
  fileCount: z.number().int().positive(),
});
export type GameDownload = z.infer<typeof GameDownloadSchema>;

/** A link to the torrent some of a title's files came from, to share with someone else. */
export const FileMagnetSchema = z.strictObject({
  releaseName: NonEmptyStringSchema,
  magnetUri: MagnetUriSchema,
  /** The files that came from it. A season or an album is often one torrent. */
  fileIds: z.array(MediaFileIdSchema).min(1),
});
export type FileMagnet = z.infer<typeof FileMagnetSchema>;

const albumParams = z.strictObject({ titleId: TitleIdSchema });
const gameParams = z.strictObject({ titleId: TitleIdSchema, platform: GamePlatformSchema });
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
    access: 'member',
    params,
    responses: { 200: MediaInfoSchema },
    errors: [404],
  }),
  createLinks: defineRoute({
    method: 'POST',
    path: '/api/files/:fileId/links',
    summary: 'Create short-lived links that play or download a file',
    auth: 'device',
    access: 'member',
    params,
    responses: { 201: FileLinksSchema },
    errors: [404],
  }),
  createSeasonLinks: defineRoute({
    method: 'POST',
    path: '/api/files/seasons/:seasonId/links',
    summary: "Create short-lived links for a season's files, in episode order",
    auth: 'device',
    access: 'member',
    params: z.strictObject({ seasonId: SeasonIdSchema }),
    responses: { 201: z.strictObject({ files: z.array(FileLinksSchema) }) },
    errors: [404],
  }),
  stream: defineRoute({
    method: 'GET',
    path: '/api/files/:fileId/stream',
    summary: 'Play a file. Supports Range',
    auth: 'signed',
    access: 'member',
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
    access: 'member',
    params,
    query: signature,
    responses: { 200: bytes, 206: bytes },
    errors: [404, 416],
  }),
  createAlbumDownload: defineRoute({
    method: 'POST',
    path: '/api/files/albums/:titleId/links',
    summary: 'Create a short-lived link that saves an album as one ZIP',
    auth: 'device',
    access: 'member',
    params: albumParams,
    responses: { 201: AlbumDownloadSchema },
    errors: [404],
  }),
  downloadAlbum: defineRoute({
    method: 'GET',
    path: '/api/files/albums/:titleId/download',
    summary: "Save an album's files as one ZIP, made as it is sent. No Range",
    auth: 'signed',
    access: 'member',
    params: albumParams,
    query: signature,
    responses: { 200: { contentType: 'application/zip' } },
    errors: [404],
  }),
  createGameDownload: defineRoute({
    method: 'POST',
    path: '/api/files/games/:titleId/:platform/links',
    summary: "Create a short-lived link that saves a game's files for one platform",
    auth: 'device',
    access: 'member',
    params: gameParams,
    responses: { 201: GameDownloadSchema },
    errors: [404],
  }),
  downloadGame: defineRoute({
    method: 'GET',
    path: '/api/files/games/:titleId/:platform/download',
    summary: "Save a game's files for one platform as one ZIP, made as it is sent. No Range",
    auth: 'signed',
    access: 'member',
    params: gameParams,
    query: signature,
    responses: { 200: { contentType: 'application/zip' } },
    errors: [404],
  }),
  // For admins: what a member may pass on is the admin's to decide.
  listMagnets: defineRoute({
    method: 'GET',
    path: '/api/files/titles/:titleId/magnets',
    summary:
      "List magnet links for the torrents a title's files came from. Files ArrHub didn't download have none",
    auth: 'device',
    params: albumParams,
    responses: { 200: z.strictObject({ magnets: z.array(FileMagnetSchema) }) },
    errors: [404],
  }),
};

// Smaller copies to save to a phone (DEV-381). A copy is H.264 and AAC in MP4, made by ffmpeg
// from a library file, which is only ever read. Copies are cached for a while, then removed.

/** Made from the file, its size and time, and the options, so the same request finds the same copy. */
export const CopyIdSchema = z
  .string()
  .regex(/^[a-f0-9]{32}$/)
  .brand('CopyId');
export type CopyId = z.infer<typeof CopyIdSchema>;

/** The most lines of picture. A smaller file keeps its size: a copy is never scaled up. */
export const CopyHeightSchema = z.union([z.literal(720), z.literal(1080)]);
export type CopyHeight = z.infer<typeof CopyHeightSchema>;

export const CopyOptionsSchema = z.strictObject({
  height: CopyHeightSchema,
  // Stream indexes, as `info` lists them. The audio is mixed down to stereo.
  audioTrack: z.number().int().min(0),
  // Text subtitles stay a track that can be turned off. Picture subtitles, such as PGS, are
  // burned into the picture, because MP4 can't carry them.
  subtitleTrack: z.number().int().min(0).optional(),
});
export type CopyOptions = z.infer<typeof CopyOptionsSchema>;

export const CopyStatusSchema = z.enum(['queued', 'converting', 'ready', 'failed', 'cancelled']);
export type CopyStatus = z.infer<typeof CopyStatusSchema>;

export const CopySchema = CopyOptionsSchema.extend({
  id: CopyIdSchema,
  fileId: MediaFileIdSchema,
  status: CopyStatusSchema,
  // From 0 to 1. Known only while converting and after.
  progress: z.number().min(0).max(1),
  // How the chosen subtitles are carried, if any.
  subtitles: z.enum(['none', 'track', 'burned']),
  // A guess from the running time and the target bitrate, until the copy is ready.
  estimatedSizeBytes: z.number().int().min(0),
  sizeBytes: z.number().int().min(0).optional(),
  fileName: NonEmptyStringSchema,
  // Why it failed. Safe to show.
  error: NonEmptyStringSchema.optional(),
  createdAt: IsoDateTimeSchema,
  // When a ready copy is removed from the cache.
  expiresAt: IsoDateTimeSchema.optional(),
  // A signed link that saves a ready copy, and when that link stops working. Ask again for a new one.
  downloadUrl: ServerPathSchema.optional(),
  downloadExpiresAt: IsoDateTimeSchema.optional(),
});
export type Copy = z.infer<typeof CopySchema>;

export const CopyEstimateSchema = z.strictObject({
  height: CopyHeightSchema,
  // An estimate, from the running time and the target bitrate. The real size depends on the picture.
  estimatedSizeBytes: z.number().int().min(0),
});
export type CopyEstimate = z.infer<typeof CopyEstimateSchema>;

export const FileCopiesSchema = z.strictObject({
  // The original's size.
  sizeBytes: z.number().int().min(0),
  estimates: z.array(CopyEstimateSchema),
  // Copies of this file that are queued, converting, or ready in the cache.
  copies: z.array(CopySchema),
});
export type FileCopies = z.infer<typeof FileCopiesSchema>;

export const CopySettingsSchema = z.strictObject({
  // How long a ready copy is kept, from when it was made.
  keepDays: z.number().int().min(1).max(365),
  // The most the cache may hold. The oldest copies go first.
  maxCacheGb: z.number().min(1).max(100_000),
});
export type CopySettings = z.infer<typeof CopySettingsSchema>;

const copyParams = params.extend({ copyId: CopyIdSchema });

export const copyRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/files/:fileId/copies',
    summary: "List a file's smaller copies, with estimated sizes for new ones",
    auth: 'device',
    access: 'member',
    params,
    responses: { 200: FileCopiesSchema },
    errors: [404, 422, 503],
  }),
  start: defineRoute({
    method: 'POST',
    path: '/api/files/:fileId/copies',
    summary: 'Queue a smaller copy for a phone, or find the one already made',
    auth: 'device',
    access: 'member',
    params,
    body: CopyOptionsSchema,
    responses: { 201: CopySchema },
    errors: [404, 422, 503],
  }),
  get: defineRoute({
    method: 'GET',
    path: '/api/files/:fileId/copies/:copyId',
    summary: 'Get a copy, with its progress, or its download link once ready',
    auth: 'device',
    access: 'member',
    params: copyParams,
    responses: { 200: CopySchema },
    errors: [404],
  }),
  cancel: defineRoute({
    method: 'DELETE',
    path: '/api/files/:fileId/copies/:copyId',
    summary: 'Cancel a copy, or remove a ready one from the cache. The original is untouched',
    auth: 'device',
    access: 'member',
    params: copyParams,
    responses: { 204: null },
    errors: [404],
  }),
  download: defineRoute({
    method: 'GET',
    path: '/api/files/:fileId/copies/:copyId/download',
    summary: 'Save a ready copy, named by Content-Disposition. Supports Range',
    auth: 'signed',
    access: 'member',
    params: copyParams,
    query: signature,
    responses: { 200: bytes, 206: bytes },
    errors: [404, 416],
  }),
  getSettings: defineRoute({
    method: 'GET',
    path: '/api/files/copy-settings',
    summary: 'Get how long copies are kept, and how much space they may take',
    auth: 'device',
    responses: { 200: CopySettingsSchema },
  }),
  updateSettings: defineRoute({
    method: 'PATCH',
    path: '/api/files/copy-settings',
    summary: 'Change how long copies are kept, or how much space they may take',
    auth: 'device',
    body: CopySettingsSchema.partial(),
    responses: { 200: CopySettingsSchema },
  }),
};
