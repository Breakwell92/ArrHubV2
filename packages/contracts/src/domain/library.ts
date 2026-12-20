import { z } from 'zod';
import { IsoDateTimeSchema, NonEmptyStringSchema } from './common.js';
import {
  EpisodeIdSchema,
  GrabIdSchema,
  HistoryEventIdSchema,
  MediaFileIdSchema,
  ReleaseIdSchema,
  TitleIdSchema,
} from './ids.js';
import { LanguageVerdictSchema } from './language.js';

// A file in the library. One file can hold several episodes; a film's file has none.
export const MediaFileSchema = z.strictObject({
  id: MediaFileIdSchema,
  titleId: TitleIdSchema,
  episodeIds: z.array(EpisodeIdSchema),
  path: NonEmptyStringSchema,
  sizeBytes: z.number().int().min(0),
  quality: z.string().min(1).optional(),
  releaseGroup: z.string().min(1).optional(),
  // The release it was imported from. Absent for files that were already in the library.
  releaseId: ReleaseIdSchema.optional(),
  verdict: LanguageVerdictSchema.optional(),
  addedAt: IsoDateTimeSchema,
});
export type MediaFile = z.infer<typeof MediaFileSchema>;

export const HistoryEventTypeSchema = z.enum([
  'grabbed',
  'grab_failed',
  'download_failed',
  'imported',
  'import_failed',
  'language_check_passed',
  'language_check_failed',
  'blocklisted',
  'file_deleted',
]);
export type HistoryEventType = z.infer<typeof HistoryEventTypeSchema>;

export const HistoryEventSchema = z.strictObject({
  id: HistoryEventIdSchema,
  type: HistoryEventTypeSchema,
  titleId: TitleIdSchema,
  releaseId: ReleaseIdSchema.optional(),
  grabId: GrabIdSchema.optional(),
  message: NonEmptyStringSchema,
  createdAt: IsoDateTimeSchema,
});
export type HistoryEvent = z.infer<typeof HistoryEventSchema>;
