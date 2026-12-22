import { z } from 'zod';
import {
  EpisodeIdSchema,
  EpisodeSchema,
  GamePlatformSchema,
  IsoDateSchema,
  LibrarySectionSchema,
  MediaFileSchema,
  MediaTypeSchema,
  NonEmptyStringSchema,
  SeasonIdSchema,
  SeasonSchema,
  TitleIdSchema,
  TitleSchema,
} from '../domain/index.js';
import { listQuery, manyOf, pageOf, queryBoolean, ServerPathSchema } from './common.js';
import { defineRoute } from './route.js';

/**
 * - `downloaded`: there is a file for everything that is out.
 * - `wanted`: something is not downloaded, and it is monitored, so V2 looks for it.
 * - `missing`: something is not downloaded, and V2 is not looking for it.
 */
export const TitleStatusSchema = z.enum(['downloaded', 'wanted', 'missing']);
export type TitleStatus = z.infer<typeof TitleStatusSchema>;

export const LibraryTitleSchema = TitleSchema.extend({
  status: TitleStatusSchema,
  // In the queue now. Only the list says so.
  downloading: z.boolean().optional(),
  posterUrl: ServerPathSchema.optional(),
  backdropUrl: ServerPathSchema.optional(),
});
export type LibraryTitle = z.infer<typeof LibraryTitleSchema>;

/** A platform a game is wanted on, and whether it has a file for it. */
export const WantedGamePlatformSchema = z.strictObject({
  platform: GamePlatformSchema,
  monitored: z.boolean(),
  status: TitleStatusSchema,
});
export type WantedGamePlatform = z.infer<typeof WantedGamePlatformSchema>;

/**
 * Films have no seasons or episodes. A file names the episodes it holds. `platforms` is only for
 * games: each platform the game is wanted on.
 */
export const LibraryTitleDetailSchema = LibraryTitleSchema.extend({
  seasons: z.array(SeasonSchema),
  episodes: z.array(EpisodeSchema),
  files: z.array(MediaFileSchema),
  platforms: z.array(WantedGamePlatformSchema).optional(),
});
export type LibraryTitleDetail = z.infer<typeof LibraryTitleDetailSchema>;

/** Platforms, each once. */
export const GamePlatformListSchema = z
  .array(GamePlatformSchema)
  .min(1)
  .refine((platforms) => new Set(platforms).size === platforms.length, 'platforms must be unique');

/**
 * Only what identifies the title is required. Left out: the default quality profile and first media
 * folder for its type, the default language preference, monitored, and no search. `platforms` is
 * only for games: those it is wanted on. Left out, the one platform the game is on, if it is on one.
 * `folder` is the title's own folder, for a title that already has one: a whole path inside a media
 * root, and only for films, series and anime.
 */
export const AddTitleSchema = TitleSchema.pick({
  mediaType: true,
  externalIds: true,
  qualityProfileId: true,
  rootFolder: true,
  folder: true,
  languagePreference: true,
}).extend({
  monitored: z.boolean().optional(),
  searchNow: z.boolean().optional(),
  platforms: GamePlatformListSchema.optional(),
});

/**
 * The added title. `warning` is `no_media_folder` when it has no root folder and its media type has
 * no media folder in the settings, so its downloads can't be imported until one is chosen.
 */
export const AddedTitleSchema = LibraryTitleDetailSchema.extend({
  warning: z.enum(['no_media_folder']).optional(),
});
export type AddedTitle = z.infer<typeof AddedTitleSchema>;

/**
 * The language preference has its own route, see `language.setTitlePreference`. `folder: null`
 * forgets the title's own folder, so new downloads go where the naming format puts them.
 */
export const UpdateTitleSchema = TitleSchema.pick({
  monitored: true,
  waitForMatch: true,
  qualityProfileId: true,
})
  .extend({ folder: NonEmptyStringSchema.nullable() })
  .partial();

const MonitoredSchema = z.strictObject({ monitored: z.boolean() });
const titleParams = z.strictObject({ titleId: TitleIdSchema });

export const libraryRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/library',
    summary: 'List the library across media types',
    auth: 'device',
    access: 'member',
    query: listQuery(['title', 'year', 'createdAt'], 'title', {
      search: NonEmptyStringSchema.optional(),
      mediaType: manyOf(MediaTypeSchema),
      section: LibrarySectionSchema.optional(),
      status: manyOf(TitleStatusSchema),
      monitored: queryBoolean(),
      downloading: queryBoolean(),
    }),
    responses: { 200: pageOf(LibraryTitleSchema) },
  }),
  get: defineRoute({
    method: 'GET',
    path: '/api/library/:titleId',
    summary: 'Get a title with its seasons, episodes and files',
    auth: 'device',
    access: 'member',
    params: titleParams,
    responses: { 200: LibraryTitleDetailSchema },
    errors: [404],
  }),
  add: defineRoute({
    method: 'POST',
    path: '/api/library',
    summary: 'Add a title',
    auth: 'device',
    access: 'member',
    body: AddTitleSchema,
    responses: { 201: AddedTitleSchema },
    errors: [404, 409],
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/library/:titleId',
    summary:
      "Change a title's monitoring, quality profile, own folder or whether to wait for a match",
    auth: 'device',
    access: 'member',
    params: titleParams,
    body: UpdateTitleSchema,
    responses: { 200: LibraryTitleDetailSchema },
    errors: [404],
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/library/:titleId',
    summary: 'Remove a title, and its files when deleteFiles is true',
    auth: 'device',
    access: 'member',
    params: titleParams,
    query: z.strictObject({ deleteFiles: queryBoolean() }),
    responses: { 204: null },
    errors: [404],
  }),
  setSeasonMonitored: defineRoute({
    method: 'PATCH',
    path: '/api/library/:titleId/seasons/:seasonId',
    summary: 'Monitor a season and all its episodes, or stop',
    auth: 'device',
    access: 'member',
    params: titleParams.extend({ seasonId: SeasonIdSchema }),
    body: MonitoredSchema,
    responses: { 200: LibraryTitleDetailSchema },
    errors: [404],
  }),
  setEpisodeMonitored: defineRoute({
    method: 'PATCH',
    path: '/api/library/:titleId/episodes/:episodeId',
    summary: 'Monitor an episode, or stop',
    auth: 'device',
    access: 'member',
    params: titleParams.extend({ episodeId: EpisodeIdSchema }),
    body: MonitoredSchema,
    responses: { 200: LibraryTitleDetailSchema },
    errors: [404],
  }),
};

/** A film's release, or one episode. `missing` is out but has no file. */
export const CalendarEntrySchema = z.strictObject({
  titleId: TitleIdSchema,
  titleName: NonEmptyStringSchema,
  mediaType: MediaTypeSchema,
  date: IsoDateSchema,
  episode: EpisodeSchema.pick({
    id: true,
    seasonNumber: true,
    episodeNumber: true,
    title: true,
  }).optional(),
  status: z.enum(['downloaded', 'missing', 'upcoming']),
});
export type CalendarEntry = z.infer<typeof CalendarEntrySchema>;

export const calendarRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/calendar',
    summary: 'List episodes and film releases between two dates, both included',
    auth: 'device',
    access: 'member',
    query: listQuery(['date'], 'date', {
      from: IsoDateSchema,
      to: IsoDateSchema,
      mediaType: manyOf(MediaTypeSchema),
    }),
    responses: { 200: pageOf(CalendarEntrySchema) },
  }),
};
