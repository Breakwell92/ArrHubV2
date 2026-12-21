import { z } from 'zod';
import { IsoDateTimeSchema, NonEmptyStringSchema, UniqueStringsSchema } from './common.js';
import { QualityProfileIdSchema } from './ids.js';
import { MediaTypeSchema } from './media.js';

export const QualitySchema = z.strictObject({
  name: NonEmptyStringSchema,
  resolution: z.number().int().positive().optional(),
  source: NonEmptyStringSchema,
  codec: NonEmptyStringSchema.optional(),
  container: NonEmptyStringSchema.optional(),
  audioChannels: z.number().int().min(0).optional(),
  order: z.number().int().min(0),
  // The one media type it is for, as music's qualities are. Absent for video qualities, which
  // films, series and anime share.
  mediaType: MediaTypeSchema.optional(),
});
export type Quality = z.infer<typeof QualitySchema>;

export const QualitySizeLimitSchema = z
  .strictObject({
    quality: NonEmptyStringSchema,
    minMbPerMinute: z.number().nonnegative(),
    preferredMbPerMinute: z.number().positive().optional(),
    maxMbPerMinute: z.number().positive().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.preferredMbPerMinute !== undefined &&
      value.preferredMbPerMinute < value.minMbPerMinute
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['preferredMbPerMinute'],
        message: 'preferredMbPerMinute must not be below minMbPerMinute',
      });
    }
    if (
      value.preferredMbPerMinute !== undefined &&
      value.maxMbPerMinute !== undefined &&
      value.preferredMbPerMinute > value.maxMbPerMinute
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['preferredMbPerMinute'],
        message: 'preferredMbPerMinute must not exceed maxMbPerMinute',
      });
    }
    if (value.maxMbPerMinute !== undefined && value.maxMbPerMinute < value.minMbPerMinute) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxMbPerMinute'],
        message: 'maxMbPerMinute must not be below minMbPerMinute',
      });
    }
  });
export type QualitySizeLimit = z.infer<typeof QualitySizeLimitSchema>;

export const QualityProfileSchema = z
  .strictObject({
    id: QualityProfileIdSchema,
    name: NonEmptyStringSchema,
    // The media type it is for. Pick lists for a title show only its type's profiles, and those
    // with no type.
    mediaType: MediaTypeSchema.optional(),
    // Ordered worst to best.
    allowedQualities: UniqueStringsSchema.min(1),
    preferredQualities: UniqueStringsSchema.optional(),
    sizeLimits: z.array(QualitySizeLimitSchema),
    upgradeUntilQuality: NonEmptyStringSchema.optional(),
    allowUpgrades: z.boolean(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .superRefine((value, ctx) => {
    const allowed = new Set(value.allowedQualities);
    for (const [index, quality] of (value.preferredQualities ?? []).entries()) {
      if (!allowed.has(quality)) {
        ctx.addIssue({
          code: 'custom',
          path: ['preferredQualities', index],
          message: 'preferred quality must be in allowedQualities',
        });
      }
    }
    if (value.upgradeUntilQuality !== undefined && !allowed.has(value.upgradeUntilQuality)) {
      ctx.addIssue({
        code: 'custom',
        path: ['upgradeUntilQuality'],
        message: 'upgradeUntilQuality must be in allowedQualities',
      });
    }
    const seen = new Set<string>();
    for (const [index, limit] of value.sizeLimits.entries()) {
      if (!allowed.has(limit.quality)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sizeLimits', index, 'quality'],
          message: 'size limit quality must be in allowedQualities',
        });
      }
      if (seen.has(limit.quality)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sizeLimits', index, 'quality'],
          message: 'duplicate size limit for quality',
        });
      }
      seen.add(limit.quality);
    }
  });
export type QualityProfile = z.infer<typeof QualityProfileSchema>;

export const compareQuality = (left: Quality, right: Quality): number => {
  if (left.order !== right.order) return left.order - right.order;
  const leftResolution = left.resolution ?? 0;
  const rightResolution = right.resolution ?? 0;
  if (leftResolution !== rightResolution) return leftResolution - rightResolution;
  if (left.name === right.name) return 0;
  return left.name < right.name ? -1 : 1;
};
