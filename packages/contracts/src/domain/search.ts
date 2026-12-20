import { z } from 'zod';
import { ConfidenceSchema, IsoDateTimeSchema, NonEmptyStringSchema } from './common.js';
import { ReleaseIdSchema, ReleasePickIdSchema, ShortlistIdSchema, TitleIdSchema } from './ids.js';
import { LanguageVerdictSchema } from './language.js';

export const ShortlistEntrySchema = z.strictObject({
  releaseId: ReleaseIdSchema,
  score: z.number(),
  reasons: z.array(z.string().min(1)),
  verdict: LanguageVerdictSchema.optional(),
  meetsRequirements: z.boolean(),
  qualityName: z.string().min(1).optional(),
  sizeBytes: z.number().int().min(0).optional(),
  seeders: z.number().int().min(0).optional(),
});
export type ShortlistEntry = z.infer<typeof ShortlistEntrySchema>;

export const RejectionCodeSchema = z.enum([
  'wrong_title',
  'quality',
  'too_big',
  'too_small',
  'seeders',
  'blocklisted',
  'language',
]);
export type RejectionCode = z.infer<typeof RejectionCodeSchema>;

export const ShortlistRejectedSchema = z.strictObject({
  releaseId: ReleaseIdSchema,
  // The filter that rejected it, to group by.
  code: RejectionCodeSchema,
  // The same in words, with the numbers.
  reason: NonEmptyStringSchema,
});
export type ShortlistRejected = z.infer<typeof ShortlistRejectedSchema>;

export const ShortlistSchema = z
  .strictObject({
    id: ShortlistIdSchema,
    titleId: TitleIdSchema,
    entries: z.array(ShortlistEntrySchema).max(10),
    rejected: z.array(ShortlistRejectedSchema),
    createdAt: IsoDateTimeSchema,
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of value.entries.entries()) {
      if (seen.has(entry.releaseId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'releaseId'],
          message: 'duplicate release in shortlist',
        });
      }
      seen.add(entry.releaseId);
    }
    const rejected = new Set<string>();
    for (const [index, entry] of value.rejected.entries()) {
      if (rejected.has(entry.releaseId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rejected', index, 'releaseId'],
          message: 'duplicate rejected release',
        });
      }
      rejected.add(entry.releaseId);
      if (seen.has(entry.releaseId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['rejected', index, 'releaseId'],
          message: 'a release cannot be both shortlisted and rejected',
        });
      }
    }
  });
export type Shortlist = z.infer<typeof ShortlistSchema>;

export const PickedBySchema = z.enum(['rules', 'ai', 'user']);
export type PickedBy = z.infer<typeof PickedBySchema>;

export const ReleasePickSchema = z.strictObject({
  id: ReleasePickIdSchema,
  titleId: TitleIdSchema,
  releaseId: ReleaseIdSchema,
  shortlistId: ShortlistIdSchema.optional(),
  reason: NonEmptyStringSchema,
  pickedBy: PickedBySchema,
  confidence: ConfidenceSchema.optional(),
  verdict: LanguageVerdictSchema.optional(),
  createdAt: IsoDateTimeSchema,
});
export type ReleasePick = z.infer<typeof ReleasePickSchema>;
