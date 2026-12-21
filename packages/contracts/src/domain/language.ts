import { z } from 'zod';
import { ConfidenceSchema, IsoDateTimeSchema } from './common.js';

export const LanguageCodeSchema = z
  .string()
  .regex(/^[a-z]{2,3}(-[a-zA-Z0-9]{2,8})?$/, 'expected a BCP 47 language tag')
  .brand('LanguageCode');
export type LanguageCode = z.infer<typeof LanguageCodeSchema>;

export const UniqueLanguageCodesSchema = z.array(LanguageCodeSchema).superRefine((values, ctx) => {
  if (new Set(values).size !== values.length) {
    ctx.addIssue({ code: 'custom', message: 'languages must be unique' });
  }
});
export type UniqueLanguageCodes = z.infer<typeof UniqueLanguageCodesSchema>;

export const LanguagePreferenceSchema = z.enum([
  'english_required',
  'english_preferred',
  'original_preferred',
  'any',
]);
export type LanguagePreference = z.infer<typeof LanguagePreferenceSchema>;

// How a release's languages meet the title's preference: in full, only as its fallback, or not.
export const LanguageMatchSchema = z.enum(['match', 'fallback', 'no_match']);
export type LanguageMatch = z.infer<typeof LanguageMatchSchema>;

export const LanguageStageSchema = z.enum([
  'release_name',
  'indexer_metadata',
  'file_list',
  'ai_judge',
  'downloaded_file_check',
]);
export type LanguageStage = z.infer<typeof LanguageStageSchema>;

export const LanguageSignalSchema = z.strictObject({
  stage: LanguageStageSchema,
  audioLanguages: UniqueLanguageCodesSchema,
  subtitleLanguages: UniqueLanguageCodesSchema,
  confidence: ConfidenceSchema,
  reasons: z.array(z.string().min(1)),
  evidence: z.string().min(1).optional(),
  checkedAt: IsoDateTimeSchema,
});
export type LanguageSignal = z.infer<typeof LanguageSignalSchema>;

export const LanguageVerdictSchema = z.strictObject({
  audioLanguages: UniqueLanguageCodesSchema,
  subtitleLanguages: UniqueLanguageCodesSchema,
  confidence: ConfidenceSchema,
  decidingStage: LanguageStageSchema,
  reasons: z.array(z.string().min(1)),
  signals: z.array(LanguageSignalSchema),
  checkedAt: IsoDateTimeSchema,
  // The AI judge was wanted, as the other stages were unsure, but an AI that is set up gave no
  // answer. The next judgement asks the judge again, and runs no other stage. Absent when final.
  aiPending: z.literal(true).optional(),
});
export type LanguageVerdict = z.infer<typeof LanguageVerdictSchema>;
