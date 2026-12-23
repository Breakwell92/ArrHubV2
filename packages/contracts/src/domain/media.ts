import { z } from 'zod';
import { IsoDateSchema, IsoDateTimeSchema, NonEmptyStringSchema, UrlSchema } from './common.js';
import { EpisodeIdSchema, QualityProfileIdSchema, SeasonIdSchema, TitleIdSchema } from './ids.js';
import { LanguageCodeSchema, LanguagePreferenceSchema } from './language.js';

export const MediaTypeSchema = z.enum(['film', 'series', 'anime', 'music', 'game']);
export type MediaType = z.infer<typeof MediaTypeSchema>;

/** What an anime is, as AniList has it. */
export const TitleFormatSchema = z.enum(['tv', 'movie', 'ova', 'ona', 'special']);
export type TitleFormat = z.infer<typeof TitleFormatSchema>;

export const ExternalIdsSchema = z
  .strictObject({
    tmdb: z.string().min(1).optional(),
    tvdb: z.string().min(1).optional(),
    anilist: z.string().min(1).optional(),
    anidb: z.string().min(1).optional(),
    imdb: z.string().min(1).optional(),
    musicbrainz: z.string().min(1).optional(),
    igdb: z.string().min(1).optional(),
  })
  .superRefine((value, ctx) => {
    if (Object.values(value).every((entry) => entry === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'at least one external id is required' });
    }
  });
export type ExternalIds = z.infer<typeof ExternalIdsSchema>;

export const TitleSchema = z.strictObject({
  id: TitleIdSchema,
  mediaType: MediaTypeSchema,
  // Only for anime, which can be a film or episodes. Absent until AniList has said.
  format: TitleFormatSchema.optional(),
  title: NonEmptyStringSchema,
  sortTitle: z.string().min(1).optional(),
  originalTitle: z.string().min(1).optional(),
  year: z.number().int().min(1800).max(9999).optional(),
  releaseDate: IsoDateSchema.optional(),
  // A film's length, or a typical episode's. Size limits are per minute.
  runtimeMinutes: z.number().int().positive().optional(),
  originalLanguage: LanguageCodeSchema.optional(),
  // Other names releases may use, such as romaji, English and regional titles.
  alternativeTitles: z.array(z.string().min(1)),
  overview: z.string().optional(),
  // Where the metadata provider keeps them. The API serves its own copies instead.
  posterUrl: UrlSchema.optional(),
  backdropUrl: UrlSchema.optional(),
  externalIds: ExternalIdsSchema,
  monitored: z.boolean(),
  // Keep searching until something meets the requirements, without asking.
  waitForMatch: z.boolean(),
  rootFolder: z.string().min(1).optional(),
  // The title's own folder, when it came with one: added from a folder already in the library, or
  // imported from Radarr or Sonarr. New films and episodes go in it, in place of the folder the
  // naming format would choose. Only films, series and anime use it.
  folder: z.string().min(1).optional(),
  qualityProfileId: QualityProfileIdSchema.optional(),
  languagePreference: LanguagePreferenceSchema.optional(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type Title = z.infer<typeof TitleSchema>;

/** The media types that keep a title's own folder for new downloads. */
export const keepsTitleFolder = (mediaType: MediaType): boolean =>
  mediaType === 'film' || mediaType === 'series' || mediaType === 'anime';

/** The parts of the library that people browse apart: films, and what comes in episodes. */
export const LibrarySectionSchema = z.enum(['films', 'tv']);
export type LibrarySection = z.infer<typeof LibrarySectionSchema>;

/**
 * Where a title belongs. An anime film is with the films, and every other anime with TV, as is one
 * whose format isn't known yet. Undefined for media types without a section.
 */
export const librarySectionOf = ({
  mediaType,
  format,
}: Pick<Title, 'mediaType' | 'format'>): LibrarySection | undefined => {
  if (mediaType === 'film') return 'films';
  if (mediaType === 'series') return 'tv';
  if (mediaType === 'anime') return format === 'movie' ? 'films' : 'tv';
  return undefined;
};

export const SeasonSchema = z.strictObject({
  id: SeasonIdSchema,
  titleId: TitleIdSchema,
  seasonNumber: z.number().int().min(0),
  name: z.string().min(1).optional(),
  airDate: IsoDateSchema.optional(),
  overview: z.string().optional(),
  monitored: z.boolean(),
  episodeCount: z.number().int().min(0),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type Season = z.infer<typeof SeasonSchema>;

export const EpisodeSchema = z.strictObject({
  id: EpisodeIdSchema,
  titleId: TitleIdSchema,
  seasonId: SeasonIdSchema.optional(),
  seasonNumber: z.number().int().min(0),
  episodeNumber: z.number().int().min(1),
  absoluteNumber: z.number().int().min(1).optional(),
  title: z.string().min(1).optional(),
  airDate: IsoDateSchema.optional(),
  overview: z.string().optional(),
  monitored: z.boolean(),
  runtimeMinutes: z.number().int().min(0).optional(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type Episode = z.infer<typeof EpisodeSchema>;

export const GamePlatformSchema = z.enum([
  'windows',
  'macos',
  'linux',
  'android',
  'switch',
  'switch_2',
  'wii',
  'wii_u',
  'gamecube',
  'n64',
  'snes',
  'nes',
  'game_boy',
  'game_boy_advance',
  'nintendo_ds',
  'nintendo_3ds',
  'ps1',
  'ps2',
  'ps3',
  'ps4',
  'ps5',
  'psp',
  'ps_vita',
  'xbox',
  'xbox_360',
  'xbox_one',
  'xbox_series',
  'dreamcast',
  'mega_drive',
  'other',
]);
export type GamePlatform = z.infer<typeof GamePlatformSchema>;

/** Where a game was released. `other` is a region ArrHub doesn't list. */
export const GameRegionSchema = z.enum([
  'europe',
  'north_america',
  'australia',
  'new_zealand',
  'japan',
  'china',
  'asia',
  'worldwide',
  'korea',
  'brazil',
  'other',
]);
export type GameRegion = z.infer<typeof GameRegionSchema>;
