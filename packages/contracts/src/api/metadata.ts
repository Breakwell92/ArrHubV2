import { z } from 'zod';
import {
  MediaTypeSchema,
  NonEmptyStringSchema,
  TitleIdSchema,
  TitleSchema,
} from '../domain/index.js';
import { MetadataCharacterSchema } from '../plugins/metadata.js';
import { ServerPathSchema } from './common.js';
import { TitleStatusSchema } from './library.js';
import { defineRoute } from './route.js';

/** Something that can be added. `library` is there when it already was. */
export const MetadataResultSchema = TitleSchema.pick({
  mediaType: true,
  format: true,
  externalIds: true,
  title: true,
  year: true,
  releaseDate: true,
  overview: true,
}).extend({
  posterUrl: ServerPathSchema.optional(),
  library: z.strictObject({ titleId: TitleIdSchema, status: TitleStatusSchema }).optional(),
});
export type MetadataResult = z.infer<typeof MetadataResultSchema>;

export const DiscoverSectionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.enum(['trending', 'popular', 'upcoming']),
    items: z.array(MetadataResultSchema),
  }),
  z.strictObject({
    kind: z.literal('because_you_have'),
    titleId: TitleIdSchema,
    titleName: NonEmptyStringSchema,
    items: z.array(MetadataResultSchema),
  }),
  z.strictObject({
    kind: z.literal('genre'),
    /** Its name, such as Fantasy. One row for each. */
    genre: NonEmptyStringSchema,
    /** The most popular first. They have no `overview`, as there are many of these rows. */
    items: z.array(MetadataResultSchema),
  }),
]);
export type DiscoverSection = z.infer<typeof DiscoverSectionSchema>;

/** Why Discover has nothing of a media type. */
export const DiscoverUnavailableSchema = z.strictObject({
  mediaType: MediaTypeSchema,
  /** `tmdb_key_missing`: no TMDB key is set. `tmdb_key_refused`: TMDB refused the one that is. */
  reason: z.enum(['tmdb_key_missing', 'tmdb_key_refused']),
});
export type DiscoverUnavailable = z.infer<typeof DiscoverUnavailableSchema>;

/*
 * The Discover detail and person views. Display only: TMDB's data here must never reach a model,
 * so no MCP tool or chat tool calls these routes, and the server refuses its own internal token.
 */

/** Where a detail or person view comes from. A title's id there is its `externalIds` entry. */
export const DiscoverProviderSchema = z.enum(['tmdb', 'anilist']);
export type DiscoverProvider = z.infer<typeof DiscoverProviderSchema>;

const providerId = z.string().regex(/^[1-9]\d{0,9}$/, 'a provider id is a number');

export const CastMemberSchema = z.strictObject({
  personId: providerId,
  name: NonEmptyStringSchema,
  character: NonEmptyStringSchema.optional(),
  photoUrl: ServerPathSchema.optional(),
});
export type CastMember = z.infer<typeof CastMemberSchema>;

export const CharacterSchema = MetadataCharacterSchema.extend({
  photoUrl: ServerPathSchema.optional(),
  voiceActors: z.array(
    MetadataCharacterSchema.shape.voiceActors.element.extend({
      photoUrl: ServerPathSchema.optional(),
    }),
  ),
});
export type Character = z.infer<typeof CharacterSchema>;

export const TitleDetailsSchema = z.strictObject({
  provider: DiscoverProviderSchema,
  /** The title, as Discover's rows have it, to add or open. */
  item: MetadataResultSchema,
  backdropUrl: ServerPathSchema.optional(),
  runtimeMinutes: z.number().int().min(0).optional(),
  seasonCount: z.number().int().min(0).optional(),
  episodeCount: z.number().int().min(0).optional(),
  genres: z.array(NonEmptyStringSchema),
  /** Out of 10. */
  rating: z.number().min(0).max(10).optional(),
  /** Films and series. */
  cast: z.array(CastMemberSchema),
  /** Anime, with their Japanese and English voices. */
  characters: z.array(CharacterSchema),
  recommendations: z.array(MetadataResultSchema),
});
export type TitleDetails = z.infer<typeof TitleDetailsSchema>;

export const PersonCreditSchema = z.strictObject({
  item: MetadataResultSchema,
  role: NonEmptyStringSchema.optional(),
  knownFor: z.boolean(),
});
export type PersonCredit = z.infer<typeof PersonCreditSchema>;

export const PersonSchema = z.strictObject({
  provider: DiscoverProviderSchema,
  personId: providerId,
  name: NonEmptyStringSchema,
  biography: NonEmptyStringSchema.optional(),
  photoUrl: ServerPathSchema.optional(),
  birthday: z.iso.date().optional(),
  department: NonEmptyStringSchema.optional(),
  /** Known-for first, then the newest first. */
  credits: z.array(PersonCreditSchema),
});
export type Person = z.infer<typeof PersonSchema>;

export const metadataRoutes = {
  search: defineRoute({
    method: 'GET',
    path: '/api/metadata/search',
    summary: 'Look up titles to add, best match first',
    auth: 'device',
    access: 'requester',
    query: z.strictObject({ query: NonEmptyStringSchema, mediaType: MediaTypeSchema.optional() }),
    responses: { 200: z.strictObject({ results: z.array(MetadataResultSchema) }) },
    errors: [502],
  }),
  discover: defineRoute({
    method: 'GET',
    path: '/api/discover',
    summary: 'Rows of titles to browse',
    auth: 'device',
    access: 'requester',
    responses: {
      200: z.strictObject({
        rows: z.array(DiscoverSectionSchema),
        /** Media types with no rows because a provider isn't set up. */
        unavailable: z.array(DiscoverUnavailableSchema).optional(),
      }),
    },
    errors: [502],
  }),
  details: defineRoute({
    method: 'GET',
    path: '/api/discover/details/:provider/:mediaType/:id',
    summary: 'A title with its cast and titles like it. For people only, never a model',
    auth: 'device',
    access: 'requester',
    params: z.strictObject({
      provider: DiscoverProviderSchema,
      mediaType: z.enum(['film', 'series', 'anime']),
      id: providerId,
    }),
    responses: { 200: TitleDetailsSchema },
    errors: [403, 404, 502, 503],
  }),
  person: defineRoute({
    method: 'GET',
    path: '/api/discover/people/:provider/:id',
    summary: 'A person with their titles. For people only, never a model',
    auth: 'device',
    access: 'requester',
    params: z.strictObject({ provider: DiscoverProviderSchema, id: providerId }),
    responses: { 200: PersonSchema },
    errors: [403, 404, 502, 503],
  }),
  image: defineRoute({
    method: 'GET',
    path: '/api/images/:imageId',
    // Open, because <img> can't send a header and posters are public. The server must only answer
    // for ids it handed out in a posterUrl, never fetch an address the caller chose.
    summary: 'Get a proxied poster',
    auth: 'none',
    access: 'requester',
    params: z.strictObject({ imageId: z.string().regex(/^[\w-]+$/) }),
    responses: { 200: { contentType: 'image/*' } },
    errors: [404],
  }),
};
