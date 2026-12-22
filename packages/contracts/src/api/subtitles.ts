import { z } from 'zod';
import {
  IsoDateTimeSchema,
  LanguageCodeSchema,
  MediaFileIdSchema,
  NonEmptyStringSchema,
  TitleIdSchema,
} from '../domain/index.js';
import { defineRoute } from './route.js';

// English subtitles from OpenSubtitles, for files with only the original audio (DEV-378). They are
// saved beside the video, named for Plex, such as `Movie (2020).en.srt`.

/** A subtitle file beside a video, such as `Movie (2020).en.srt`. */
export const SidecarSubtitleSchema = z.strictObject({
  // The file's name, in the video's folder. It is also how the subtitle is asked for.
  fileName: NonEmptyStringSchema,
  // From the name, such as `en` in `Movie.en.srt`. Absent when the name doesn't say.
  language: LanguageCodeSchema.optional(),
  forced: z.boolean(),
  hearingImpaired: z.boolean(),
  // SRT and WebVTT. The built-in player can show these.
  playable: z.boolean(),
});
export type SidecarSubtitle = z.infer<typeof SidecarSubtitleSchema>;

/**
 * Where English subtitles were found: `inside` the video, `beside` it as a sidecar file, or
 * `none`. `unknown` when the video's tracks couldn't be read, such as without ffprobe.
 */
export const EnglishSubtitlesSchema = z.enum(['inside', 'beside', 'none', 'unknown']);
export type EnglishSubtitles = z.infer<typeof EnglishSubtitlesSchema>;

/**
 * How the last search ended: `saved` a subtitle, found the file `present` already has English
 * subtitles, found `not_found`, or `failed`, such as when OpenSubtitles couldn't be reached.
 */
export const SubtitleSearchStatusSchema = z.enum(['saved', 'present', 'not_found', 'failed']);
export type SubtitleSearchStatus = z.infer<typeof SubtitleSearchStatusSchema>;

export const SubtitleSearchSchema = z.strictObject({
  status: SubtitleSearchStatusSchema,
  at: IsoDateTimeSchema,
  // Searches that found nothing in a row.
  attempts: z.number().int().min(0),
  // When it is searched again by itself. Absent when it won't be.
  nextAttemptAt: IsoDateTimeSchema.optional(),
  // The subtitle that was saved.
  fileName: NonEmptyStringSchema.optional(),
  // Why it failed. Safe to show.
  message: NonEmptyStringSchema.optional(),
});
export type SubtitleSearch = z.infer<typeof SubtitleSearchSchema>;

export const FileSubtitlesSchema = z.strictObject({
  fileId: MediaFileIdSchema,
  english: EnglishSubtitlesSchema,
  // The title's language preference takes original audio with English subtitles, the file has no
  // English audio and no English subtitles. Such files are searched for after import.
  needed: z.boolean(),
  sidecars: z.array(SidecarSubtitleSchema),
  search: SubtitleSearchSchema.optional(),
});
export type FileSubtitles = z.infer<typeof FileSubtitlesSchema>;

export const TitleSubtitlesSchema = z.strictObject({
  // False until an OpenSubtitles key is set. `message` then says what is missing.
  enabled: z.boolean(),
  message: NonEmptyStringSchema.optional(),
  files: z.array(FileSubtitlesSchema),
});
export type TitleSubtitles = z.infer<typeof TitleSubtitlesSchema>;

/** A sidecar subtitle as WebVTT, which browsers show. SRT is converted. */
export const SubtitleTextSchema = z.strictObject({
  fileName: NonEmptyStringSchema,
  language: LanguageCodeSchema.optional(),
  vtt: z.string(),
});
export type SubtitleText = z.infer<typeof SubtitleTextSchema>;

const fileParams = z.strictObject({ fileId: MediaFileIdSchema });

export const subtitleRoutes = {
  getTitle: defineRoute({
    method: 'GET',
    path: '/api/subtitles/titles/:titleId',
    summary: "List the subtitles of a title's files, and the last search for each",
    auth: 'device',
    access: 'member',
    params: z.strictObject({ titleId: TitleIdSchema }),
    responses: { 200: TitleSubtitlesSchema },
    errors: [404],
  }),
  getFile: defineRoute({
    method: 'GET',
    path: '/api/subtitles/files/:fileId',
    summary: "List a file's subtitles, and the last search for it",
    auth: 'device',
    access: 'member',
    params: fileParams,
    responses: { 200: FileSubtitlesSchema },
    errors: [404],
  }),
  find: defineRoute({
    method: 'POST',
    path: '/api/subtitles/files/:fileId/find',
    summary: 'Search OpenSubtitles for English subtitles now, and save the best beside the file',
    auth: 'device',
    access: 'member',
    params: fileParams,
    responses: { 200: FileSubtitlesSchema },
    // 422 for a file outside the media folders. 503 without an OpenSubtitles key and account.
    errors: [404, 422, 503],
  }),
  read: defineRoute({
    method: 'GET',
    path: '/api/subtitles/files/:fileId/sidecars/:fileName',
    summary: 'Get a subtitle beside a file as WebVTT, for the player',
    auth: 'device',
    access: 'member',
    params: fileParams.extend({ fileName: NonEmptyStringSchema }),
    responses: { 200: SubtitleTextSchema },
    // 422 for a format the player can't show, such as ASS.
    errors: [404, 422],
  }),
};
