import { z } from 'zod';
import {
  MediaTypeSchema,
  NonEmptyStringSchema,
  TitleIdSchema,
  TitleSchema,
} from '../domain/index.js';
import { ServerPathSchema } from './common.js';
import { TitleStatusSchema } from './library.js';
import { defineRoute } from './route.js';

/** Something that can be added. `library` is there when it already was. */
export const MetadataResultSchema = TitleSchema.pick({
  mediaType: true,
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
]);
export type DiscoverSection = z.infer<typeof DiscoverSectionSchema>;

export const metadataRoutes = {
  search: defineRoute({
    method: 'GET',
    path: '/api/metadata/search',
    summary: 'Look up titles to add, best match first',
    auth: 'device',
    query: z.strictObject({ query: NonEmptyStringSchema, mediaType: MediaTypeSchema.optional() }),
    responses: { 200: z.strictObject({ results: z.array(MetadataResultSchema) }) },
    errors: [502],
  }),
  discover: defineRoute({
    method: 'GET',
    path: '/api/discover',
    summary: 'Rows of titles to browse',
    auth: 'device',
    responses: { 200: z.strictObject({ rows: z.array(DiscoverSectionSchema) }) },
    errors: [502],
  }),
  image: defineRoute({
    method: 'GET',
    path: '/api/images/:imageId',
    // Open, because <img> can't send a header and posters are public. The server must only answer
    // for ids it handed out in a posterUrl, never fetch an address the caller chose.
    summary: 'Get a proxied poster',
    auth: 'none',
    params: z.strictObject({ imageId: z.string().regex(/^[\w-]+$/) }),
    responses: { 200: { contentType: 'image/*' } },
    errors: [404],
  }),
};
