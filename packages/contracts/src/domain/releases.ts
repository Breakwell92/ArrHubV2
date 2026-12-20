import { z } from 'zod';
import {
  InfoHashSchema,
  IsoDateSchema,
  IsoDateTimeSchema,
  NonEmptyStringSchema,
  UrlSchema,
} from './common.js';
import { IndexerIdSchema, ReleaseIdSchema, SeasonIdSchema, TitleIdSchema } from './ids.js';
import { UniqueLanguageCodesSchema } from './language.js';
import { GamePlatformSchema } from './media.js';

const uniqueNumbers = (min: number) =>
  z.array(z.number().int().min(min)).superRefine((values, ctx) => {
    if (new Set(values).size !== values.length) {
      ctx.addIssue({ code: 'custom', message: 'values must be unique' });
    }
  });

export const ParsedReleaseSchema = z
  .strictObject({
    rawTitle: NonEmptyStringSchema,
    title: z.string().min(1).optional(),
    year: z.number().int().min(1800).max(9999).optional(),
    seasons: uniqueNumbers(0),
    episodes: uniqueNumbers(1),
    absoluteEpisodes: uniqueNumbers(1),
    // For daily shows, which are named by date instead of episode number.
    airDate: IsoDateSchema.optional(),
    quality: z.string().min(1).optional(),
    resolution: z.number().int().positive().optional(),
    source: z.string().min(1).optional(),
    codec: z.string().min(1).optional(),
    container: z.string().min(1).optional(),
    releaseGroup: z.string().min(1).optional(),
    audioLanguages: UniqueLanguageCodesSchema,
    subtitleLanguages: UniqueLanguageCodesSchema,
    edition: z.string().min(1).optional(),
    platform: GamePlatformSchema.optional(),
    audioChannels: z.number().int().min(0).optional(),
    proper: z.boolean(),
    repack: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.seasons.length > 1 && value.episodes.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['episodes'],
        message: 'episodes cannot be given when multiple seasons are present',
      });
    }
  });
export type ParsedRelease = z.infer<typeof ParsedReleaseSchema>;

const downloadUrlSchema = z.string().refine((value) => {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'magnet:'
  );
}, 'expected an http, https or magnet download URL');

export const ReleaseSchema = z.strictObject({
  id: ReleaseIdSchema,
  titleId: TitleIdSchema.optional(),
  seasonId: SeasonIdSchema.optional(),
  parsed: ParsedReleaseSchema,
  releaseName: NonEmptyStringSchema,
  indexerId: IndexerIdSchema,
  downloadUrl: downloadUrlSchema,
  detailsUrl: UrlSchema.optional(),
  infoHash: InfoHashSchema.optional(),
  sizeBytes: z.number().int().min(0),
  seeders: z.number().int().min(0).optional(),
  leechers: z.number().int().min(0).optional(),
  publishDate: IsoDateTimeSchema.optional(),
  guid: NonEmptyStringSchema.optional(),
  createdAt: IsoDateTimeSchema,
});
export type Release = z.infer<typeof ReleaseSchema>;
