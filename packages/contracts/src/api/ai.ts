import { z } from 'zod';
import {
  AiEndpointSettingsSchema,
  AiSettingsSchema,
  NonEmptyStringSchema,
  UrlSchema,
} from '../domain/index.js';
import { CheckResultSchema, SecretSchema } from './common.js';
import { defineRoute } from './route.js';

export const AiConfigSchema = AiSettingsSchema.safeExtend({
  // The speech model that checks files without language tags. Absent means off.
  speechCheckUrl: UrlSchema.optional(),
});
export type AiConfig = z.infer<typeof AiConfigSchema>;

export const UpdateAiEndpointSchema = AiEndpointSettingsSchema.omit({ hasApiKey: true })
  .extend({ apiKey: SecretSchema.nullable() })
  .partial();

export const UpdateAiConfigSchema = z
  .strictObject(AiConfigSchema.shape)
  .extend({
    local: UpdateAiEndpointSchema.nullable(),
    frontier: UpdateAiEndpointSchema.nullable(),
    speechCheckUrl: UrlSchema.nullable(),
  })
  .partial();

/** Grabs a model may make through MCP in a day, until someone changes it. */
export const defaultMcpDailyGrabCap = 10;

export const McpConfigSchema = z.strictObject({
  hasToken: z.boolean(),
  homeNetworkOnly: z.boolean(),
  // The most grabs the MCP token may make in a day, so a runaway model can't fill the disk.
  // 0 means none.
  dailyGrabCap: z.number().int().min(0).max(1000),
});
export type McpConfig = z.infer<typeof McpConfigSchema>;

export const aiRoutes = {
  getSettings: defineRoute({
    method: 'GET',
    path: '/api/ai/settings',
    summary: 'Get the AI settings',
    auth: 'device',
    responses: { 200: AiConfigSchema },
  }),
  updateSettings: defineRoute({
    method: 'PATCH',
    path: '/api/ai/settings',
    summary: 'Change the AI settings',
    auth: 'device',
    body: UpdateAiConfigSchema,
    responses: { 200: AiConfigSchema },
  }),
  test: defineRoute({
    method: 'POST',
    path: '/api/ai/test',
    summary: 'Test an AI endpoint with these changes, without saving them',
    auth: 'device',
    body: z.strictObject({
      endpoint: z.enum(['local', 'frontier']),
      changes: UpdateAiEndpointSchema.optional(),
    }),
    responses: { 200: CheckResultSchema },
  }),
  getMcp: defineRoute({
    method: 'GET',
    path: '/api/ai/mcp',
    summary: 'Get the MCP server settings',
    auth: 'device',
    responses: { 200: McpConfigSchema },
  }),
  updateMcp: defineRoute({
    method: 'PATCH',
    path: '/api/ai/mcp',
    summary: 'Change the MCP server settings',
    auth: 'device',
    body: McpConfigSchema.pick({ homeNetworkOnly: true, dailyGrabCap: true }).partial(),
    responses: { 200: McpConfigSchema },
  }),
  rotateMcpToken: defineRoute({
    method: 'POST',
    path: '/api/ai/mcp/token',
    // Like a device token, it is stored hashed, so it can't be shown again later.
    summary: 'Replace the MCP token and show the new one once',
    auth: 'device',
    responses: { 201: z.strictObject({ token: NonEmptyStringSchema }) },
  }),
};
