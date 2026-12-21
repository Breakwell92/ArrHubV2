import { z } from 'zod';

/*
 * The parts of IGDB's answers the provider reads. IGDB leaves out a field that has no value, and
 * only expands a reference when the query names a field inside it, so each is optional.
 */

const id = z.number().int().positive();
/** Seconds since 1970, in UTC. */
const unixTime = z.number().int();

export const PlatformSchema = z.object({
  id,
  name: z.string().min(1).optional(),
  abbreviation: z.string().min(1).optional(),
});
export type IgdbPlatformAnswer = z.infer<typeof PlatformSchema>;

export const ReleaseDateSchema = z.object({
  id,
  date: unixTime.optional(),
  human: z.string().min(1).optional(),
  y: z.number().int().optional(),
  m: z.number().int().min(1).max(12).optional(),
  platform: PlatformSchema.optional(),
  /** Deprecated by IGDB for `release_region`, and read when that is missing. */
  region: z.number().int().optional(),
  release_region: z.object({ id, region: z.string().min(1).optional() }).optional(),
  /** Deprecated by IGDB for `date_format`, and read when that is missing. */
  category: z.number().int().optional(),
  date_format: z.object({ id, format: z.string().min(1).optional() }).optional(),
});
export type IgdbReleaseDateAnswer = z.infer<typeof ReleaseDateSchema>;

export const GameSchema = z.object({
  id,
  name: z.string().min(1),
  summary: z.string().optional(),
  first_release_date: unixTime.optional(),
  alternative_names: z.array(z.object({ id, name: z.string().optional() })).optional(),
  /** Theme ids, unexpanded. */
  themes: z.array(id).optional(),
  cover: z.object({ id, image_id: z.string().optional() }).optional(),
  platforms: z.array(PlatformSchema).optional(),
  release_dates: z.array(ReleaseDateSchema).optional(),
});
export type IgdbGameAnswer = z.infer<typeof GameSchema>;

export const GamesSchema = z.array(GameSchema);
