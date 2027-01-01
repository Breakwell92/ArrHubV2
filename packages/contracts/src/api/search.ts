import { z } from 'zod';
import {
  EpisodeIdSchema,
  GamePlatformSchema,
  GrabSchema,
  IndexerIdSchema,
  LanguageMatchSchema,
  LanguageVerdictSchema,
  MagnetUriSchema,
  NonEmptyStringSchema,
  ReleaseIdSchema,
  ReleasePickSchema,
  ReleaseSchema,
  SeasonIdSchema,
  ShortlistIdSchema,
  ShortlistSchema,
  TitleIdSchema,
} from '../domain/index.js';
import { defineRoute } from './route.js';

/**
 * What to search for: a whole title, one season (as a pack), or one episode. For a game, `platform`
 * is the one to search for; left out, every wanted platform that has no file yet.
 */
export const SearchTargetSchema = z.strictObject({
  titleId: TitleIdSchema,
  seasonId: SeasonIdSchema.optional(),
  episodeId: EpisodeIdSchema.optional(),
  platform: GamePlatformSchema.optional(),
});
export type SearchTarget = z.infer<typeof SearchTargetSchema>;

/** A release without the fields that can hold an indexer key. */
export const SearchReleaseSchema = ReleaseSchema.omit({
  downloadUrl: true,
  guid: true,
  categories: true,
  attributes: true,
}).extend({
  // The most the title's quality profile allows for this release, when there is a limit.
  maxSizeBytes: z.number().int().min(0).optional(),
  // The language engine's verdict, and how it meets the title's preference, once it is judged.
  verdict: LanguageVerdictSchema.optional(),
  languageMatch: LanguageMatchSchema.optional(),
});
export type SearchRelease = z.infer<typeof SearchReleaseSchema>;

export const IndexerSearchSchema = z.strictObject({
  indexerId: IndexerIdSchema,
  name: NonEmptyStringSchema,
  status: z.enum(['searching', 'done', 'failed']),
  error: NonEmptyStringSchema.optional(),
});
export type IndexerSearch = z.infer<typeof IndexerSearchSchema>;

/**
 * An interactive search: its shortlist, filled in as each indexer answers. `releases` holds the
 * details of every shortlisted and rejected release. `pick` is what V2 itself would grab, and why.
 */
export const SearchSchema = ShortlistSchema.safeExtend({
  seasonId: SeasonIdSchema.optional(),
  episodeId: EpisodeIdSchema.optional(),
  status: z.enum(['running', 'done']),
  indexers: z.array(IndexerSearchSchema),
  releases: z.array(SearchReleaseSchema),
  pick: ReleasePickSchema.optional(),
});
export type Search = z.infer<typeof SearchSchema>;

/** A grab without its torrent address and magnet link, which can hold an indexer key. */
export const GrabSummarySchema = z
  .strictObject(GrabSchema.shape)
  .omit({ torrentUrl: true, magnetUri: true });
export type GrabSummary = z.infer<typeof GrabSummarySchema>;

export const searchRoutes = {
  start: defineRoute({
    method: 'POST',
    path: '/api/searches',
    // Answers at once. A search_progress event follows each time there is more to get.
    summary: 'Start an interactive search',
    auth: 'device',
    access: 'member',
    body: SearchTargetSchema,
    responses: { 202: SearchSchema },
    errors: [404],
  }),
  get: defineRoute({
    method: 'GET',
    path: '/api/searches/:searchId',
    summary: 'Get what an interactive search has found so far',
    auth: 'device',
    access: 'member',
    params: z.strictObject({ searchId: ShortlistIdSchema }),
    responses: { 200: SearchSchema },
    errors: [404],
  }),
  automatic: defineRoute({
    method: 'POST',
    path: '/api/searches/automatic',
    summary: 'Search in the background and let V2 pick and grab',
    auth: 'device',
    access: 'member',
    body: SearchTargetSchema,
    responses: { 202: null },
    errors: [404],
  }),
  grab: defineRoute({
    method: 'POST',
    path: '/api/grabs',
    summary: 'Grab a release from an interactive search',
    auth: 'device',
    access: 'member',
    body: z.strictObject({ searchId: ShortlistIdSchema, releaseId: ReleaseIdSchema }),
    responses: { 201: GrabSummarySchema },
    errors: [404, 409, 502],
  }),
  // For admins, as for the files' links. A GET, though it may ask the indexer: nothing changes.
  magnet: defineRoute({
    method: 'GET',
    path: '/api/releases/:releaseId/magnet',
    summary: 'Get a magnet link for a release, to share. It holds no indexer key',
    auth: 'device',
    params: z.strictObject({ releaseId: ReleaseIdSchema }),
    responses: { 200: z.strictObject({ magnetUri: MagnetUriSchema }) },
    errors: [404, 409, 502],
  }),
};
