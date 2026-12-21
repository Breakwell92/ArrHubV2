import { anthropicDefaults } from '@arrhub/ai';
import type { AiClientSettings } from '@arrhub/ai';
import {
  AiEndpointSettingsSchema,
  AiSettingsSchema,
  problemTypes,
  UrlSchema,
} from '@arrhub/contracts';
import type {
  AiConfig,
  AiEndpointSettings,
  AiSettings,
  UpdateAiConfigSchema,
  UpdateAiEndpointSchema,
} from '@arrhub/contracts';
import type { AiEndpointInput, AiSettingsInput, AiSlot, Database } from '@arrhub/db';
import { z } from 'zod';
import { ProblemError } from '../../app/problem.js';

export type AiConfigUpdate = z.infer<typeof UpdateAiConfigSchema>;
export type AiEndpointUpdate = z.infer<typeof UpdateAiEndpointSchema>;

/** What the web UI sees before AI is set up. */
export const defaultSettings = (): AiSettings => ({
  fallback: 'none',
  timeoutSeconds: 30,
  autoGrab: 'when_confident',
  autoPickClosest: true,
});

// The speech check isn't part of the AI settings the database knows, so it has its own key.
const speechKey = 'ai.speechCheck';
const SpeechSchema = z.object({ url: UrlSchema.optional() });

export const readConfig = (database: Database): AiConfig => {
  const settings = database.ai.get() ?? defaultSettings();
  const url = database.settings.get(speechKey, SpeechSchema)?.url;
  return url === undefined ? settings : { ...settings, speechCheckUrl: url };
};

/** The settings with their keys, for the client. Undefined when there is no model to ask. */
export const clientSettings = (database: Database): AiClientSettings | undefined => {
  const settings = database.ai.get();
  if (!settings) return undefined;
  const withKey = (slot: AiSlot) => {
    const endpoint = settings[slot];
    if (!endpoint) return undefined;
    const { protocol, baseUrl, model } = endpoint;
    return { protocol, baseUrl, model, apiKey: database.ai.getApiKey(slot) };
  };
  const local = withKey('local');
  const frontier = settings.fallback === 'frontier' ? withKey('frontier') : undefined;
  if (!local && !frontier) return undefined;
  return { local, fallback: settings.fallback, frontier, timeoutSeconds: settings.timeoutSeconds };
};

const sameOrigin = (left: string | undefined, right: string) =>
  left !== undefined && new URL(left).origin === new URL(right).origin;

const invalid = (errors: { path: string; message: string }[]): ProblemError =>
  new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    errors,
  });

const defined = <T extends object>(value: T) =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };

/** An endpoint as stored, so saving it keeps its key. */
const withoutKey = ({ protocol, baseUrl, model }: AiEndpointInput | AiEndpointSettings) => ({
  protocol,
  baseUrl,
  model,
});

/**
 * Applies changes to a stored endpoint. Anthropic's address and a current model fill in what is
 * left out. The stored key is only kept for the same address, so a changed address can't be used
 * to send it somewhere else. `apiKey` undefined means keep the stored one.
 */
export const applyEndpoint = (
  slot: AiSlot,
  stored: AiEndpointSettings | undefined,
  changes: AiEndpointUpdate,
): AiEndpointInput => {
  const { apiKey, ...rest } = changes;
  const merged: Partial<AiEndpointSettings> = {
    ...(stored && withoutKey(stored)),
    ...defined(rest),
  };
  merged.protocol ??= 'openai';
  if (merged.protocol === 'anthropic') {
    merged.baseUrl ??= anthropicDefaults.baseUrl;
    merged.model ??= anthropicDefaults.model;
  }
  const result = AiEndpointSettingsSchema.omit({ hasApiKey: true }).safeParse(merged);
  const errors = (result.error?.issues ?? []).map(({ path, message }) => ({
    path: ['body', slot, ...path].join('.'),
    message: path[0] === 'baseUrl' && merged.baseUrl === undefined ? 'set the address' : message,
  }));
  if (result.success) {
    const url = new URL(result.data.baseUrl);
    if (url.username || url.password || url.search) {
      errors.push({
        path: `body.${slot}.baseUrl`,
        message: 'put the key in its own field, not in the address',
      });
    }
  }
  if (!result.success || errors.length > 0) throw invalid(errors);
  const next = result.data;
  if (apiKey !== undefined) return { ...next, apiKey };
  return sameOrigin(stored?.baseUrl, next.baseUrl) ? next : { ...next, apiKey: null };
};

/** Applies a PATCH body to what is stored, answering 400 when the result isn't valid. */
export const applyUpdate = (
  database: Database,
  { local, frontier, speechCheckUrl, ...general }: AiConfigUpdate,
): { settings: AiSettingsInput; speechCheckUrl: string | undefined } => {
  const stored = database.ai.get() ?? defaultSettings();
  const endpoint = (slot: AiSlot, changes: AiEndpointUpdate | null | undefined) => {
    if (changes === null) return undefined;
    const current = stored[slot];
    if (changes === undefined) return current && withoutKey(current);
    return applyEndpoint(slot, current, changes);
  };
  // The endpoints replace the stored ones, and one left undefined is removed.
  const settings = defined({
    ...stored,
    ...defined(general),
    local: endpoint('local', local),
    frontier: endpoint('frontier', frontier),
  }) as AiSettingsInput;
  // The database checks the same, but a failure there would be our fault rather than a 400.
  const check = AiSettingsSchema.safeParse({
    ...settings,
    local: settings.local && { ...withoutKey(settings.local), hasApiKey: false },
    frontier: settings.frontier && { ...withoutKey(settings.frontier), hasApiKey: false },
  });
  if (!check.success) {
    throw invalid(
      check.error.issues.map(({ path, message }) => ({
        path: ['body', ...path].join('.'),
        message,
      })),
    );
  }
  const current = database.settings.get(speechKey, SpeechSchema)?.url;
  return {
    settings,
    speechCheckUrl: speechCheckUrl === null ? undefined : (speechCheckUrl ?? current),
  };
};

export const saveConfig = (
  database: Database,
  { settings, speechCheckUrl }: ReturnType<typeof applyUpdate>,
): AiConfig => {
  database.ai.save(settings);
  database.settings.set(speechKey, speechCheckUrl === undefined ? {} : { url: speechCheckUrl });
  return readConfig(database);
};
