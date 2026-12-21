import { IsoDateTimeSchema, MediaFileIdSchema, TitleIdSchema } from '@arrhub/contracts';
import { z } from 'zod';

/** Where the scan keeps its place, so a restart carries on from the title it was in. */
export const libraryScanKey = 'libraryScan';
/** Library files the user chose to keep in the wrong language. */
export const acceptedFilesKey = 'libraryScan.accepted';

const count = z.number().int().min(0);

/** The title being scanned, and its files done so far. */
const CurrentSchema = z.strictObject({
  titleId: TitleIdSchema,
  // A re-check reads every file again. A title in the library scan reads only the files that
  // have never been checked, and judges the rest by their stored verdict.
  reason: z.enum(['library', 'recheck']),
  done: z.array(MediaFileIdSchema),
});
export type CurrentTitle = z.infer<typeof CurrentSchema>;

/** A scan of the whole library, title by title in id order. */
const RunSchema = z.strictObject({
  startedAt: IsoDateTimeSchema,
  // The last title finished. Titles after it are still to do.
  after: TitleIdSchema.optional(),
  checked: count,
  total: count,
  mismatches: count,
  failed: count,
});
export type LibraryRun = z.infer<typeof RunSchema>;

export const LibraryScanStateSchema = z.strictObject({
  run: RunSchema.optional(),
  current: CurrentSchema.optional(),
  // A scan of the whole library was asked for, ahead of its time.
  requested: z.literal(true).optional(),
  lastFinishedAt: IsoDateTimeSchema.optional(),
});
export type LibraryScanState = z.infer<typeof LibraryScanStateSchema>;

/** A kept file, by its id and size: a file replaced at the same path is checked again. */
export const AcceptedFilesSchema = z.array(
  z.strictObject({
    mediaFileId: MediaFileIdSchema,
    sizeBytes: count,
    acceptedAt: IsoDateTimeSchema,
  }),
);
export type AcceptedFiles = z.infer<typeof AcceptedFilesSchema>;
