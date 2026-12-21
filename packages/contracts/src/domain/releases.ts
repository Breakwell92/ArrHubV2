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
import { GamePlatformSchema, GameRegionSchema } from './media.js';
import { ParsedMusicSchema } from './music.js';

const uniqueNumbers = (min: number) =>
  z.array(z.number().int().min(min)).superRefine((values, ctx) => {
    if (new Set(values).size !== values.length) {
      ctx.addIssue({ code: 'custom', message: 'values must be unique' });
    }
  });

/** What a game release's name says beyond its title, platform and languages. Games only. */
export const ParsedGameReleaseSchema = z.strictObject({
  // As the name gives them, such as EUR and USA, in order. Empty when it names none.
  regions: z.array(GameRegionSchema),
  // The game's version or build as written, without the v, such as 1.0.2.
  version: z.string().min(1).optional(),
  // Only an update or patch for the game, not the game itself.
  update: z.boolean(),
  // Only downloadable content for the game, not the game itself.
  dlc: z.boolean(),
});
export type ParsedGameRelease = z.infer<typeof ParsedGameReleaseSchema>;

export const ParsedReleaseSchema = z
  .strictObject({
    rawTitle: NonEmptyStringSchema,
    title: z.string().min(1).optional(),
    // Further titles in the same name, such as English beside romaji.
    alternativeTitles: z.array(z.string().min(1)),
    year: z.number().int().min(1800).max(9999).optional(),
    seasons: uniqueNumbers(0),
    episodes: uniqueNumbers(1),
    absoluteEpisodes: uniqueNumbers(1),
    // For daily shows, which are named by date instead of episode number.
    airDate: IsoDateSchema.optional(),
    // Everything there is: a whole season, or every episode of an anime.
    complete: z.boolean(),
    // Only for anime extras. Absent for normal episodes and films.
    special: z.enum(['ova', 'ona', 'special', 'movie']).optional(),
    // The part or cour of a season the name says it holds, as in "S3 Part 2" or "Cour 4". Anime only.
    part: z.number().int().min(1).optional(),
    // A corrected release of the same episode, such as 2 for v2.
    version: z.number().int().min(1).optional(),
    quality: z.string().min(1).optional(),
    resolution: z.number().int().positive().optional(),
    source: z.string().min(1).optional(),
    codec: z.string().min(1).optional(),
    container: z.string().min(1).optional(),
    releaseGroup: z.string().min(1).optional(),
    audioLanguages: UniqueLanguageCodesSchema,
    subtitleLanguages: UniqueLanguageCodesSchema,
    // The words in the name about language, as written, such as "Dual-Audio". The language engine
    // decides what they mean.
    languageTokens: z.array(z.string().min(1)),
    edition: z.string().min(1).optional(),
    platform: GamePlatformSchema.optional(),
    game: ParsedGameReleaseSchema.optional(),
    // The artist and the audio encoding. Music only.
    music: ParsedMusicSchema.optional(),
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
  // The indexer's own category ids.
  categories: z.array(z.number().int()),
  // Extra facts, such as Torznab attributes. A name can repeat, so each has a list of values.
  // Indexer providers leave out any that hold a link or a key.
  attributes: z.record(z.string(), z.array(z.string())),
  createdAt: IsoDateTimeSchema,
});
export type Release = z.infer<typeof ReleaseSchema>;
