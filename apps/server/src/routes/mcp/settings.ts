import { defaultMcpDailyGrabCap, McpConfigSchema } from '@arrhub/contracts';
import type { McpConfig } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { z } from 'zod';

// The token is kept as its hash, like a device token, so it can only be shown when it is made.
const key = 'mcp';
const StoredSchema = z.object({
  homeNetworkOnly: z.boolean(),
  tokenHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  // Absent until someone changes it, which means the default.
  dailyGrabCap: McpConfigSchema.shape.dailyGrabCap.optional(),
});
export type StoredMcpSettings = z.infer<typeof StoredSchema>;

/** Until someone changes it, MCP has no token and only the home network may use it. */
export const readStored = (database: Database): StoredMcpSettings =>
  database.settings.get(key, StoredSchema) ?? { homeNetworkOnly: true };

export const saveStored = (database: Database, settings: StoredMcpSettings): void => {
  database.settings.set(key, StoredSchema.parse(settings));
};

export const toConfig = ({
  homeNetworkOnly,
  tokenHash,
  dailyGrabCap,
}: StoredMcpSettings): McpConfig => ({
  hasToken: tokenHash !== undefined,
  homeNetworkOnly,
  dailyGrabCap: dailyGrabCap ?? defaultMcpDailyGrabCap,
});
