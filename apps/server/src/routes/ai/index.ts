import { HttpAiClient } from '@arrhub/ai';
import type { AiEndpoint } from '@arrhub/ai';
import { aiRoutes } from '@arrhub/contracts';
import type { CheckResult } from '@arrhub/contracts';
import type { AiSlot } from '@arrhub/db';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import {
  applyEndpoint,
  applyUpdate,
  clientSettings,
  defaultSettings,
  readConfig,
  saveConfig,
} from './settings.js';

const TestAnswerSchema = z.strictObject({ ok: z.boolean() });

/** Asks one endpoint a small question, with the same timeout and schema handling as every call. */
const testEndpoint = async (
  slot: AiSlot,
  endpoint: AiEndpoint,
  timeoutSeconds: number,
): Promise<CheckResult> => {
  const client = new HttpAiClient(
    slot === 'local'
      ? { local: endpoint, fallback: 'none', timeoutSeconds }
      : { fallback: 'frontier', frontier: endpoint, timeoutSeconds },
  );
  const started = performance.now();
  const answer = await client.complete({
    system: 'You check that a connection works.',
    prompt: 'Answer with {"ok": true}.',
    schema: TestAnswerSchema,
  });
  if (!answer.reachable) return { ok: false, message: answer.reason };
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  return { ok: true, message: `${endpoint.model} answered in ${String(seconds)} s` };
};

/**
 * The AI settings, the connection test, and the client in `registry.ai`, which is rebuilt when the
 * settings change. API keys stay in the database: GET answers `hasApiKey`, and nothing logs them.
 */
export const createAiFeature = (): Feature =>
  defineFeature(({ route, database, registry }) => {
    const reload = () => {
      const settings = clientSettings(database);
      registry.ai = settings && new HttpAiClient(settings);
    };
    reload();

    route(aiRoutes.getSettings).handle(() => readConfig(database));

    route(aiRoutes.updateSettings).handle(({ body }) => {
      const saved = saveConfig(database, applyUpdate(database, body));
      reload();
      return saved;
    });

    route(aiRoutes.test).handle(async ({ body }) => {
      const slot = body.endpoint;
      const stored = database.ai.get() ?? defaultSettings();
      const { apiKey, ...input } = applyEndpoint(slot, stored[slot], body.changes ?? {});
      // Left out means the stored one, which `applyEndpoint` only keeps for the same address.
      const key = apiKey === undefined ? database.ai.getApiKey(slot) : (apiKey ?? undefined);
      return testEndpoint(slot, { ...input, apiKey: key }, stored.timeoutSeconds);
    });
  });

export default createAiFeature();
