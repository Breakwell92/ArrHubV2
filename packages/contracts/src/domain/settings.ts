import { z } from 'zod';
import { ConfidenceSchema, IsoDateTimeSchema, NonEmptyStringSchema, UrlSchema } from './common.js';
import { IndexerIdSchema } from './ids.js';
import { LanguagePreferenceSchema } from './language.js';
import { MediaTypeSchema } from './media.js';

// These shapes reach the web UI, so a stored secret shows only as a has... flag.

export const IndexerSchema = z.strictObject({
  id: IndexerIdSchema,
  name: NonEmptyStringSchema,
  kind: z.enum(['torznab', 'definition']),
  // The Cardigann-style definition it uses, when kind is 'definition'.
  definitionId: z.string().min(1).optional(),
  baseUrl: UrlSchema,
  hasApiKey: z.boolean(),
  enabled: z.boolean(),
  // Lower numbers are tried first.
  priority: z.number().int().min(1),
  minSeeders: z.number().int().min(0),
  useFlareSolverr: z.boolean(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type Indexer = z.infer<typeof IndexerSchema>;

export const IndexerHealthSchema = z.strictObject({
  indexerId: IndexerIdSchema,
  status: z.enum(['healthy', 'failing', 'unknown']),
  consecutiveFailures: z.number().int().min(0),
  lastSuccessAt: IsoDateTimeSchema.optional(),
  lastFailureAt: IsoDateTimeSchema.optional(),
  lastError: z.string().min(1).optional(),
  // How long the latest answer took.
  responseMs: z.number().int().min(0).optional(),
});
export type IndexerHealth = z.infer<typeof IndexerHealthSchema>;

export const DownloadClientSettingsSchema = z.strictObject({
  baseUrl: UrlSchema,
  username: z.string().min(1).optional(),
  hasPassword: z.boolean(),
  // When set, nothing is grabbed unless the client is bound to this interface and it is up.
  vpnInterface: z.string().min(1).optional(),
  // qBittorrent runs in a container, such as behind gluetun, so its VPN interface isn't on this
  // machine. The VPN check then trusts qBittorrent's own interface list. Absent means false.
  inContainer: z.boolean().optional(),
  // The client's category for each media type. Never one that Radarr or Sonarr uses.
  categories: z.partialRecord(MediaTypeSchema, NonEmptyStringSchema),
});
export type DownloadClientSettings = z.infer<typeof DownloadClientSettingsSchema>;

export const AiFallbackSchema = z.enum(['none', 'frontier']);
export type AiFallback = z.infer<typeof AiFallbackSchema>;

export const AiEndpointSettingsSchema = z.strictObject({
  protocol: z.enum(['openai', 'anthropic']),
  baseUrl: UrlSchema,
  model: NonEmptyStringSchema,
  hasApiKey: z.boolean(),
});
export type AiEndpointSettings = z.infer<typeof AiEndpointSettingsSchema>;

export const AiSettingsSchema = z
  .strictObject({
    local: AiEndpointSettingsSchema.optional(),
    fallback: AiFallbackSchema,
    frontier: AiEndpointSettingsSchema.optional(),
    timeoutSeconds: z.number().positive(),
    autoGrab: z.enum(['when_confident', 'always_ask']),
    // With no AI reachable, grab the top rule score instead of asking.
    autoPickClosest: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.fallback === 'frontier' && value.frontier === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['frontier'],
        message: 'the frontier fallback needs an endpoint',
      });
    }
  });
export type AiSettings = z.infer<typeof AiSettingsSchema>;

export const LanguageSettingsSchema = z.strictObject({
  libraryDefault: LanguagePreferenceSchema,
  animeDefault: LanguagePreferenceSchema,
  confidenceThreshold: ConfidenceSchema,
});
export type LanguageSettings = z.infer<typeof LanguageSettingsSchema>;

// How often a release group or indexer turned out to have the language it claimed.
export const ReputationSchema = z.strictObject({
  kind: z.enum(['release_group', 'indexer']),
  // A release group's name, or an indexer's id.
  key: NonEmptyStringSchema,
  // What the release name said, such as "dual_audio".
  claim: NonEmptyStringSchema,
  // Not whole numbers, because old outcomes fade.
  correct: z.number().min(0),
  wrong: z.number().min(0),
  updatedAt: IsoDateTimeSchema,
});
export type Reputation = z.infer<typeof ReputationSchema>;
