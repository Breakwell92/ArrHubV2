import { z } from 'zod';
import {
  IsoDateTimeSchema,
  LanguagePreferenceSchema,
  LanguageSettingsSchema,
  LanguageVerdictSchema,
  ReleaseIdSchema,
  ReputationSchema,
  TitleIdSchema,
} from '../domain/index.js';
import { listQuery, manyOf, pageOf } from './common.js';
import { defineRoute } from './route.js';

const params = z.strictObject({ titleId: TitleIdSchema });

const count = z.number().int().min(0);

// The check of files already in the library against their title's language preference.
export const LibraryScanStatusSchema = z.strictObject({
  // Working now, rather than waiting for its next turn. It looks for work every minute.
  running: z.boolean(),
  // The scan of the whole library in progress, which a restart continues. Absent between scans.
  library: z
    .strictObject({
      // Files done so far, whether read again or skipped as already checked.
      checked: count,
      total: count,
      // Files that fail their title's preference.
      mismatches: count,
      // Files that could not be read.
      failed: count,
      startedAt: IsoDateTimeSchema,
    })
    .optional(),
  // The title whose files are being checked.
  titleId: TitleIdSchema.optional(),
  // Titles waiting for a re-check.
  waitingTitles: count,
  // When the last scan of the whole library ended. Absent before the first.
  lastFinishedAt: IsoDateTimeSchema.optional(),
});
export type LibraryScanStatus = z.infer<typeof LibraryScanStatusSchema>;

export const languageRoutes = {
  getSettings: defineRoute({
    method: 'GET',
    path: '/api/language/settings',
    summary: 'Get the default language preferences',
    auth: 'device',
    access: 'member',
    responses: { 200: LanguageSettingsSchema },
  }),
  updateSettings: defineRoute({
    method: 'PATCH',
    path: '/api/language/settings',
    summary: 'Change the default language preferences',
    auth: 'device',
    body: LanguageSettingsSchema.partial(),
    responses: { 200: LanguageSettingsSchema },
  }),
  setTitlePreference: defineRoute({
    method: 'PUT',
    path: '/api/language/titles/:titleId',
    // Never downloads anything. When the title has files, offer recheckTitle.
    summary: "Set a title's language preference, or null to follow the default",
    auth: 'device',
    access: 'member',
    params,
    body: z.strictObject({ preference: LanguagePreferenceSchema.nullable() }),
    responses: { 204: null },
    errors: [404],
  }),
  recheckTitle: defineRoute({
    method: 'POST',
    path: '/api/language/titles/:titleId/recheck',
    // Each file's outcome arrives as a language_check event.
    summary: "Check a title's files against its language preference in the background",
    auth: 'device',
    access: 'member',
    params,
    responses: { 202: null },
    errors: [404],
  }),
  scanLibrary: defineRoute({
    method: 'POST',
    path: '/api/language/library-scan',
    // Without a titleId it scans the whole library, continuing one in progress. With one it is the
    // same as recheckTitle. Wrong files go to Needs attention; no file is moved or deleted.
    summary: 'Check files already in the library against their language preference',
    auth: 'device',
    body: z.strictObject({ titleId: TitleIdSchema.optional() }),
    responses: { 202: LibraryScanStatusSchema },
    errors: [404],
  }),
  rejudgeRelease: defineRoute({
    method: 'POST',
    path: '/api/language/releases/:releaseId/rejudge',
    // Only a verdict with aiPending changes: the AI judge is asked again, and no other stage runs.
    // Any other verdict is final and comes back as it is. 404 when the release has no verdict.
    summary: 'Ask the AI judge again about a release whose verdict waits on it',
    auth: 'device',
    params: z.strictObject({ releaseId: ReleaseIdSchema }),
    responses: { 200: LanguageVerdictSchema },
    errors: [404, 409],
  }),
  reputation: defineRoute({
    method: 'GET',
    path: '/api/language/reputation',
    summary: 'List how often release groups and indexers had the language they claimed',
    auth: 'device',
    query: listQuery(['key', 'correct', 'wrong', 'updatedAt'], '-updatedAt', {
      kind: manyOf(ReputationSchema.shape.kind),
    }),
    responses: { 200: pageOf(ReputationSchema) },
  }),
};
