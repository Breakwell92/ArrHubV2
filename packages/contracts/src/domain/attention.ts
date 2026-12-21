import { z } from 'zod';
import { ConfidenceSchema, IsoDateTimeSchema, NonEmptyStringSchema } from './common.js';
import {
  AttentionItemIdSchema,
  IndexerIdSchema,
  ReleaseIdSchema,
  ShortlistIdSchema,
  TitleIdSchema,
} from './ids.js';
import { LanguageVerdictSchema } from './language.js';
import { ShortlistEntrySchema } from './search.js';

export const AttentionKindSchema = z.enum([
  'low_confidence',
  'failed_check',
  'ai_unreachable',
  'nothing_meets_requirements',
  'approval_required',
  'vpn_check_failed',
  'indexer_failing',
  'disk_space_low',
  // A file already in the library fails the title's language preference. No download waits on it.
  'library_mismatch',
  // A media type has no library folder, so its imports would fail. Saving one resolves it.
  'media_folder_missing',
  // A download folder and a library folder are on different mounts, so imports copy, not hard-link.
  'hard_links_unavailable',
]);
export type AttentionKind = z.infer<typeof AttentionKindSchema>;

const aboutTheServer: readonly AttentionKind[] = [
  'vpn_check_failed',
  'indexer_failing',
  'disk_space_low',
  'media_folder_missing',
  'hard_links_unavailable',
];

export const AttentionItemSchema = z
  .strictObject({
    id: AttentionItemIdSchema,
    // Absent when it is about the server rather than one title.
    titleId: TitleIdSchema.optional(),
    // The indexer that is failing.
    indexerId: IndexerIdSchema.optional(),
    kind: AttentionKindSchema,
    releaseId: ReleaseIdSchema.optional(),
    shortlistId: ShortlistIdSchema.optional(),
    message: NonEmptyStringSchema,
    confidence: ConfidenceSchema.optional(),
    verdict: LanguageVerdictSchema.optional(),
    offers: z.array(ShortlistEntrySchema),
    resolved: z.boolean(),
    resolvedAt: IsoDateTimeSchema.optional(),
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .superRefine((value, ctx) => {
    if (value.titleId === undefined && !aboutTheServer.includes(value.kind)) {
      ctx.addIssue({ code: 'custom', path: ['titleId'], message: 'this kind is about a title' });
    }
    if (value.kind === 'indexer_failing' && value.indexerId === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['indexerId'],
        message: 'indexer_failing must name the indexer',
      });
    }
    if (value.kind === 'low_confidence' && value.confidence === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['confidence'],
        message: 'low_confidence requires a confidence',
      });
    }
    if (value.kind === 'ai_unreachable' && value.offers.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['offers'],
        message: 'ai_unreachable should carry the offers that could not be judged',
      });
    }
    if (value.kind === 'nothing_meets_requirements' && value.offers.length > 2) {
      ctx.addIssue({
        code: 'custom',
        path: ['offers'],
        message: 'nothing_meets_requirements offers are limited to two',
      });
    }
    if (value.resolved && value.resolvedAt === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['resolvedAt'],
        message: 'a resolved item must have a resolvedAt timestamp',
      });
    }
    if (!value.resolved && value.resolvedAt !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['resolvedAt'],
        message: 'an unresolved item must not have a resolvedAt timestamp',
      });
    }
  });
export type AttentionItem = z.infer<typeof AttentionItemSchema>;
