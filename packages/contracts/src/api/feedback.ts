import { z } from 'zod';
import { NonEmptyStringSchema, UrlSchema } from '../domain/index.js';
import { CheckResultSchema, SecretSchema } from './common.js';
import { defineRoute } from './route.js';

export const feedbackTitleMaxLength = 200;
export const feedbackDetailsMaxLength = 10_000;

export const FeedbackKindSchema = z.enum(['bug', 'feature']);
export type FeedbackKind = z.infer<typeof FeedbackKindSchema>;

/** A Linear project that reports can go to. */
export const FeedbackProjectSchema = z.strictObject({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
});
export type FeedbackProject = z.infer<typeof FeedbackProjectSchema>;

/**
 * Where reports go. The Linear key is never sent back: `hasApiKey` says whether one is kept.
 * Reports can be sent once there is a key and a project.
 */
export const FeedbackConfigSchema = z.strictObject({
  hasApiKey: z.boolean(),
  project: FeedbackProjectSchema.optional(),
});
export type FeedbackConfig = z.infer<typeof FeedbackConfigSchema>;

/** A null removes the field. */
export const UpdateFeedbackConfigSchema = z
  .strictObject({ apiKey: SecretSchema.nullable(), project: FeedbackProjectSchema.nullable() })
  .partial();
export type UpdateFeedbackConfig = z.infer<typeof UpdateFeedbackConfigSchema>;

/** The projects the key can see, to choose from. */
export const FeedbackTestResultSchema = CheckResultSchema.extend({
  projects: z.array(FeedbackProjectSchema),
});
export type FeedbackTestResult = z.infer<typeof FeedbackTestResultSchema>;

/**
 * A bug or a wish, in the user's own words. An AI reads these tickets, so a client adds nothing
 * from TMDB: `page` is the path alone, without a query, which can hold a title's name.
 */
export const SendFeedbackSchema = z.strictObject({
  kind: FeedbackKindSchema,
  title: z.string().trim().min(1).max(feedbackTitleMaxLength),
  details: z.string().trim().max(feedbackDetailsMaxLength).optional(),
  page: z
    .string()
    .regex(/^\/[^?#\s]*$/, 'use a path without a query')
    .max(300)
    .optional(),
  browser: z.string().max(400).optional(),
});
export type SendFeedback = z.infer<typeof SendFeedbackSchema>;

/** The ticket a report became, such as DEV-426. Only admins get its address. */
export const FeedbackTicketSchema = z.strictObject({
  identifier: NonEmptyStringSchema,
  url: UrlSchema.optional(),
});
export type FeedbackTicket = z.infer<typeof FeedbackTicketSchema>;

export const feedbackRoutes = {
  getConfig: defineRoute({
    method: 'GET',
    path: '/api/feedback/config',
    summary: 'Get where bug reports and feature requests go',
    auth: 'device',
    responses: { 200: FeedbackConfigSchema },
  }),
  updateConfig: defineRoute({
    method: 'PATCH',
    path: '/api/feedback/config',
    summary: 'Change where bug reports and feature requests go',
    auth: 'device',
    body: UpdateFeedbackConfigSchema,
    responses: { 200: FeedbackConfigSchema },
  }),
  test: defineRoute({
    method: 'POST',
    path: '/api/feedback/test',
    summary: "List Linear's projects with these changes, without saving them",
    auth: 'device',
    body: UpdateFeedbackConfigSchema,
    responses: { 200: FeedbackTestResultSchema },
  }),
  send: defineRoute({
    method: 'POST',
    path: '/api/feedback',
    summary: 'File a bug report or feature request in Linear. Members may send a few a day',
    auth: 'device',
    access: 'member',
    body: SendFeedbackSchema,
    responses: { 201: FeedbackTicketSchema },
    // 409 until Linear is set up.
    errors: [409, 429, 502],
  }),
};
