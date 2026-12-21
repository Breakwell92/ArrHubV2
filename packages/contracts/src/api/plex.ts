import { z } from 'zod';
import { NonEmptyStringSchema, UrlSchema } from '../domain/index.js';
import { SecretSchema } from './common.js';
import { defineRoute } from './route.js';

/**
 * Where Plex is, so ArrHub can ask it to scan a title's folder after an import. The token is never
 * sent back: `hasToken` says whether one is kept. `url` is absent until Plex is set up.
 */
export const PlexConfigSchema = z.strictObject({
  url: UrlSchema.optional(),
  hasToken: z.boolean(),
});
export type PlexConfig = z.infer<typeof PlexConfigSchema>;

/** A null removes the field. Removing the address turns the scans off. */
export const UpdatePlexSchema = z
  .strictObject({ url: UrlSchema.nullable(), token: SecretSchema.nullable() })
  .partial();
export type UpdatePlex = z.infer<typeof UpdatePlexSchema>;

/** One of Plex's libraries, with the folders it holds. */
export const PlexSectionSchema = z.strictObject({
  id: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  type: NonEmptyStringSchema,
  folders: z.array(NonEmptyStringSchema),
});
export type PlexSection = z.infer<typeof PlexSectionSchema>;

/** `message` says what failed, or what to check, such as a library folder Plex doesn't hold. */
export const PlexTestResultSchema = z.strictObject({
  ok: z.boolean(),
  message: NonEmptyStringSchema.optional(),
  sections: z.array(PlexSectionSchema),
});
export type PlexTestResult = z.infer<typeof PlexTestResultSchema>;

export const plexRoutes = {
  get: defineRoute({
    method: 'GET',
    path: '/api/plex',
    summary: 'Get the Plex connection',
    auth: 'device',
    responses: { 200: PlexConfigSchema },
  }),
  update: defineRoute({
    method: 'PATCH',
    path: '/api/plex',
    summary: 'Change the Plex connection',
    auth: 'device',
    body: UpdatePlexSchema,
    responses: { 200: PlexConfigSchema },
  }),
  test: defineRoute({
    method: 'POST',
    path: '/api/plex/test',
    summary: "List Plex's libraries with these changes, without saving them",
    auth: 'device',
    body: UpdatePlexSchema,
    responses: { 200: PlexTestResultSchema },
  }),
};
