import { z } from 'zod';
import {
  type AttentionKind,
  AttentionItemIdSchema,
  AttentionItemSchema,
  AttentionKindSchema,
  NonEmptyStringSchema,
  ReleaseIdSchema,
} from '../domain/index.js';
import { listQuery, manyOf, pageOf, queryBoolean } from './common.js';
import { defineRoute } from './route.js';
import { SearchReleaseSchema } from './search.js';

export const AttentionActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('grab'), releaseId: ReleaseIdSchema }),
  z.strictObject({ action: z.literal('search_again') }),
  z.strictObject({ action: z.literal('keep_anyway') }),
  // Keep searching until something meets the requirements, without asking again.
  z.strictObject({ action: z.literal('wait_for_match') }),
  z.strictObject({ action: z.literal('dismiss') }),
]);
export type AttentionAction = z.infer<typeof AttentionActionSchema>;

/** The actions each kind of item allows. The server refuses any other with a 400. */
export const attentionActions: Readonly<
  Record<AttentionKind, readonly AttentionAction['action'][]>
> = {
  low_confidence: ['grab', 'search_again', 'wait_for_match', 'dismiss'],
  failed_check: ['search_again', 'keep_anyway', 'dismiss'],
  ai_unreachable: ['grab', 'search_again', 'wait_for_match', 'dismiss'],
  nothing_meets_requirements: ['grab', 'search_again', 'wait_for_match', 'dismiss'],
  approval_required: ['grab', 'search_again', 'wait_for_match', 'dismiss'],
  vpn_check_failed: ['search_again', 'dismiss'],
  // "Search again" tests the indexer now, which ends its backoff when it answers.
  indexer_failing: ['search_again', 'dismiss'],
  disk_space_low: ['dismiss'],
  // "Search again" looks for a replacement, which the importer swaps in by its usual rules.
  // "Keep anyway" keeps the file, and the library scan stops asking about it.
  library_mismatch: ['search_again', 'keep_anyway', 'dismiss'],
  // Answered by saving a folder in the settings, which resolves it. Clients link there.
  media_folder_missing: ['dismiss'],
  // Answered by changing the install's folders, after which the next check resolves it.
  hard_links_unavailable: ['dismiss'],
};

/** `releases` holds the details of `releaseId` and every offer. */
export const AttentionEntrySchema = AttentionItemSchema.safeExtend({
  titleName: NonEmptyStringSchema.optional(),
  releases: z.array(SearchReleaseSchema),
});
export type AttentionEntry = z.infer<typeof AttentionEntrySchema>;

export const attentionRoutes = {
  list: defineRoute({
    method: 'GET',
    path: '/api/attention',
    // The nav badge is the total for resolved=false.
    summary: 'List items that need a choice',
    auth: 'device',
    query: listQuery(['createdAt'], '-createdAt', {
      resolved: queryBoolean(),
      kind: manyOf(AttentionKindSchema),
    }),
    responses: { 200: pageOf(AttentionEntrySchema) },
  }),
  act: defineRoute({
    method: 'POST',
    path: '/api/attention/:attentionItemId/actions',
    summary: 'Take an action, which resolves the item',
    auth: 'device',
    params: z.strictObject({ attentionItemId: AttentionItemIdSchema }),
    body: AttentionActionSchema,
    responses: { 200: AttentionEntrySchema },
    errors: [404, 409, 502],
  }),
};
