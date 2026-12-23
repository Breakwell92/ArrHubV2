import { z } from 'zod';
import {
  GamePlatformSchema,
  IndexerIdSchema,
  NonEmptyStringSchema,
  TitleIdSchema,
} from '../domain/index.js';
import { LibraryTitleDetailSchema } from './library.js';
import { defineRoute } from './route.js';

/*
 * Games: the platforms a game is wanted on, and which of each indexer's categories hold which
 * platform. A search for a game names one platform and only asks the categories mapped to it.
 */

/** A platform as ArrHub names it, and the folder its games go in under the games root folder. */
export const GamePlatformInfoSchema = z.strictObject({
  platform: GamePlatformSchema,
  name: NonEmptyStringSchema,
  folder: NonEmptyStringSchema,
  family: z.enum(['pc', 'mobile', 'nintendo', 'playstation', 'xbox', 'sega', 'other']),
});
export type GamePlatformInfo = z.infer<typeof GamePlatformInfoSchema>;

/** Each platform once, with whether to look for it. Left out, monitored. */
export const SetGamePlatformsSchema = z.strictObject({
  platforms: z
    .array(z.strictObject({ platform: GamePlatformSchema, monitored: z.boolean().optional() }))
    .min(1)
    .refine(
      (platforms) => new Set(platforms.map(({ platform }) => platform)).size === platforms.length,
      'platforms must be unique',
    ),
});

/**
 * One of an indexer's game categories. `defaultPlatforms` are its definition's; `platforms` what
 * searches use, which differ once changed in the settings.
 */
export const GameCategorySchema = z.strictObject({
  id: z.number().int(),
  name: NonEmptyStringSchema,
  defaultPlatforms: z.array(GamePlatformSchema),
  platforms: z.array(GamePlatformSchema),
  changed: z.boolean(),
});
export type GameCategory = z.infer<typeof GameCategorySchema>;

/** An indexer's game categories. `error` says why they couldn't be read, and they are empty. */
export const GameCategoryIndexerSchema = z.strictObject({
  indexerId: IndexerIdSchema,
  name: NonEmptyStringSchema,
  categories: z.array(GameCategorySchema),
  error: NonEmptyStringSchema.optional(),
});
export type GameCategoryIndexer = z.infer<typeof GameCategoryIndexerSchema>;

export const GameCategoryMapSchema = z.strictObject({
  platforms: z.array(GamePlatformInfoSchema),
  indexers: z.array(GameCategoryIndexerSchema),
});
export type GameCategoryMap = z.infer<typeof GameCategoryMapSchema>;

/**
 * The platforms some of an indexer's categories hold. A category left out keeps what it has; `null`
 * puts back its definition's platforms, and `[]` keeps games out of it.
 */
export const SetGameCategoriesSchema = z.strictObject({
  categories: z
    .array(
      z.strictObject({
        id: z.number().int(),
        platforms: z
          .array(GamePlatformSchema)
          .refine((platforms) => new Set(platforms).size === platforms.length)
          .nullable(),
      }),
    )
    .refine((categories) => new Set(categories.map(({ id }) => id)).size === categories.length),
});

export const gameRoutes = {
  setPlatforms: defineRoute({
    method: 'PUT',
    path: '/api/library/:titleId/platforms',
    summary: 'Set the platforms a game is wanted on',
    auth: 'device',
    access: 'member',
    params: z.strictObject({ titleId: TitleIdSchema }),
    body: SetGamePlatformsSchema,
    responses: { 200: LibraryTitleDetailSchema },
    errors: [404],
  }),
  categories: defineRoute({
    method: 'GET',
    path: '/api/library/games/categories',
    summary: "List the game platforms, and each indexer's game categories with their platforms",
    auth: 'device',
    responses: { 200: GameCategoryMapSchema },
  }),
  setCategories: defineRoute({
    method: 'PUT',
    path: '/api/library/games/categories/:indexerId',
    summary: "Change which platforms an indexer's game categories hold",
    auth: 'device',
    params: z.strictObject({ indexerId: IndexerIdSchema }),
    body: SetGameCategoriesSchema,
    responses: { 200: GameCategoryIndexerSchema },
    errors: [404],
  }),
};
