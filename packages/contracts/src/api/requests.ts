import { z } from 'zod';
import {
  IsoDateTimeSchema,
  MemberSchema,
  TitleIdSchema,
  TitleRequestIdSchema,
} from '../domain/index.js';
import { MetadataResultSchema, metadataRoutes } from './metadata.js';
import { defineRoute } from './route.js';

export const RequestStatusSchema = z.enum(['waiting', 'approved', 'declined']);
export type RequestStatus = z.infer<typeof RequestStatusSchema>;

/**
 * A title a member asked for. Its name and poster come from the metadata provider, so like all of
 * TMDB's data they are for showing in the app, and never reach a model.
 */
export const TitleRequestSchema = MetadataResultSchema.pick({
  mediaType: true,
  externalIds: true,
  title: true,
  year: true,
  posterUrl: true,
}).extend({
  id: TitleRequestIdSchema,
  member: MemberSchema.pick({ id: true, name: true }),
  status: RequestStatusSchema,
  // The title in the library, once it is approved and while it is there.
  titleId: TitleIdSchema.optional(),
  createdAt: IsoDateTimeSchema,
  decidedAt: IsoDateTimeSchema.optional(),
});
export type TitleRequest = z.infer<typeof TitleRequestSchema>;

const params = z.strictObject({ requestId: TitleRequestIdSchema });

export const titleRequestRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/requests',
    summary: "List requested titles, newest first: everyone's for an admin, else your own",
    auth: 'device',
    access: 'member',
    responses: { 200: z.strictObject({ items: z.array(TitleRequestSchema) }) },
  }),
  create: defineRoute({
    method: 'POST',
    path: '/api/requests',
    summary: 'Ask for a title. Asking again gives the request that is already waiting',
    auth: 'device',
    access: 'member',
    // Only which title. The server looks up its name, so nobody can pass one off as another.
    body: metadataRoutes.details.params,
    responses: { 201: TitleRequestSchema },
    errors: [403, 404, 409, 429, 502, 503],
  }),
  remove: defineRoute({
    method: 'DELETE',
    path: '/api/requests/:requestId',
    summary: 'Take back a request that is waiting, or clear one from the list',
    auth: 'device',
    access: 'member',
    params,
    responses: { 204: null },
    errors: [404],
  }),
  approve: defineRoute({
    method: 'POST',
    path: '/api/requests/:requestId/approve',
    summary: 'Add the title to the library with the default settings, and search for it',
    auth: 'device',
    params,
    responses: { 200: TitleRequestSchema },
    errors: [404, 409, 502, 503],
  }),
  decline: defineRoute({
    method: 'POST',
    path: '/api/requests/:requestId/decline',
    summary: 'Say no to a request',
    auth: 'device',
    params,
    responses: { 200: TitleRequestSchema },
    errors: [404, 409],
  }),
};
