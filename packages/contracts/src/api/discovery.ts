import { z } from 'zod';
import {
  ExternalIdsSchema,
  NonEmptyStringSchema,
  TitleIdSchema,
  TitleSchema,
} from '../domain/index.js';
import { manyOf, ServerPathSchema } from './common.js';
import { defineRoute } from './route.js';

/*
 * Finding titles for the AI. TMDB's terms forbid AI use, so films and series come back as opaque
 * candidate handles: the server keeps what TMDB said, for a short while, and the model only ever
 * sees the handle, the media type and the library state. The web UI resolves a handle to a name
 * for the person with `candidate`, which no MCP tool calls for the model. Anime come from AniList,
 * whose data may reach a model.
 */

/** An opaque, short-lived name for a title the server found, such as `cand_Q2x9...`. */
export const CandidateHandleSchema = z
  .string()
  .regex(/^cand_[\w-]{16,64}$/, 'a candidate handle is like cand_ and letters');
export type CandidateHandle = z.infer<typeof CandidateHandleSchema>;

/**
 * How a title stands in the library: `owned` when it is downloaded, `wanted` when it is in the
 * library but something is missing, and `new` when it isn't in the library.
 */
export const LibraryStateSchema = z.enum(['owned', 'wanted', 'new']);
export type LibraryState = z.infer<typeof LibraryStateSchema>;

/** A film or series as the model may see it: no name, year, id or anything else from TMDB. */
export const CandidateSchema = z.strictObject({
  handle: CandidateHandleSchema,
  mediaType: z.enum(['film', 'series']),
  state: LibraryStateSchema,
  /** The ArrHub title, when it is in the library. */
  titleId: TitleIdSchema.optional(),
});
export type Candidate = z.infer<typeof CandidateSchema>;

/** A candidate as the person sees it. Display only: this must never reach a model. */
export const CandidateDetailSchema = CandidateSchema.extend({
  title: NonEmptyStringSchema,
  year: TitleSchema.shape.year,
  posterUrl: ServerPathSchema.optional(),
  externalIds: ExternalIdsSchema,
  expiresAt: z.iso.datetime(),
});
export type CandidateDetail = z.infer<typeof CandidateDetailSchema>;

export const AnimeFormatSchema = z.enum(['tv', 'movie', 'ova', 'ona', 'special']);

/** An anime from AniList, whose data may reach a model. */
export const AnimeSuggestionSchema = z.strictObject({
  anilistId: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  year: z.number().int().optional(),
  format: AnimeFormatSchema.optional(),
  genres: z.array(NonEmptyStringSchema),
  state: LibraryStateSchema,
  titleId: TitleIdSchema.optional(),
});
export type AnimeSuggestion = z.infer<typeof AnimeSuggestionSchema>;

const year = z.coerce.number<number>().int().min(1900).max(2100).optional();

export const discoveryRoutes = {
  findCandidates: defineRoute({
    method: 'POST',
    path: '/api/discover/candidates',
    summary: 'Look up films or series as candidate handles, with no TMDB data',
    auth: 'device',
    body: z.strictObject({
      /** The user's own words, with a year if they gave one. */
      query: NonEmptyStringSchema.max(200),
      mediaType: z.enum(['film', 'series']),
      limit: z.number().int().min(1).max(20).default(5),
    }),
    responses: { 200: z.strictObject({ candidates: z.array(CandidateSchema) }) },
    errors: [502],
  }),
  candidate: defineRoute({
    method: 'GET',
    path: '/api/discover/candidates/:handle',
    summary: 'Show a candidate to the person. Never for a model',
    auth: 'device',
    params: z.strictObject({ handle: CandidateHandleSchema }),
    responses: { 200: CandidateDetailSchema },
    errors: [404],
  }),
  anime: defineRoute({
    method: 'GET',
    path: '/api/discover/anime',
    summary: 'Find or browse anime at AniList, by name, genres, tags, years and season',
    auth: 'device',
    query: z.strictObject({
      search: NonEmptyStringSchema.max(200).optional(),
      /** The name of an anime to find others like, as AniList's users recommend them. */
      like: NonEmptyStringSchema.max(200).optional(),
      genres: manyOf(NonEmptyStringSchema.max(40)),
      tags: manyOf(NonEmptyStringSchema.max(60)),
      formats: manyOf(AnimeFormatSchema),
      yearFrom: year,
      yearTo: year,
      season: z.enum(['winter', 'spring', 'summer', 'fall']).optional(),
      sort: z.enum(['match', 'popularity', 'score', 'trending', 'newest']).optional(),
      limit: z.coerce.number<number>().int().min(1).max(50).default(20),
    }),
    responses: {
      200: z.strictObject({
        /** The anime `like` was taken to mean, when it was given and found. */
        like: z
          .strictObject({ anilistId: NonEmptyStringSchema, name: NonEmptyStringSchema })
          .optional(),
        items: z.array(AnimeSuggestionSchema),
      }),
    },
    errors: [502],
  }),
};
