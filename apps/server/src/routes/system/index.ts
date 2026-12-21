import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAddressCheck } from '@arrhub/access';
import type { AddressCheckOptions } from '@arrhub/access';
import { systemRoutes } from '@arrhub/contracts';
import type { AiClient, SystemStatus } from '@arrhub/contracts';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { readSettings } from '../settings/general.js';
import { measureDisks } from './disks.js';
import { createToolChecks } from './tools.js';
import type { ToolChecks, ToolOptions } from './tools.js';

export const diskSpaceEveryMs = 10 * 60_000;

// The same from src/routes/system and dist/routes/system.
const readVersion = () =>
  z
    .object({ version: z.string().min(1) })
    .parse(JSON.parse(readFileSync(join(import.meta.dirname, '../../../package.json'), 'utf8')))
    .version;

const aiCacheMs = 60_000;
const aiCheckTimeoutMs = 10_000;

export interface SystemOptions {
  tools?: ToolOptions;
  /** For the check of the saved Tailscale address. */
  remote?: AddressCheckOptions;
  version?: string;
  /** For tests: the clock the AI check's one-minute cache reads. */
  now?: () => number;
}

/** The system status, and the `disk_space` event. */
export const createSystemFeature = ({
  tools = {},
  remote = {},
  version,
  now = Date.now,
}: SystemOptions = {}): Feature =>
  defineFeature(({ route, app, database, config, events, jobs, log, registry }) => {
    const startedAt = new Date().toISOString();
    const serverVersion = version ?? readVersion();
    const checkTools = createToolChecks(tools);
    const checkAddress = createAddressCheck(remote);
    let lastTools: ToolChecks | undefined;

    // A check is kept for a minute, and dropped when the client is replaced.
    let cachedAi: { client: AiClient; at: number; result: Promise<SystemStatus['ai']> } | undefined;
    const checkAi = (client: AiClient): Promise<SystemStatus['ai']> => {
      const hasLocal = database.ai.get()?.local !== undefined;
      return client.getStatus({ signal: AbortSignal.timeout(aiCheckTimeoutMs) }).then((status) =>
        status.reachable
          ? status.endpoint === 'local'
            ? { inUse: 'local' }
            : {
                inUse: 'frontier',
                message: hasLocal
                  ? 'The local model did not answer, so the fallback model is in use'
                  : 'No local model is set up',
              }
          : { inUse: 'none', message: status.reason },
      );
    };
    const settled = async (result: Promise<SystemStatus['ai']>): Promise<SystemStatus['ai']> => {
      try {
        return await result;
      } catch {
        return { inUse: 'none', message: 'The AI check did not finish' };
      }
    };
    // A failure is not cached, so the next request tries again.
    const aiStatus = async (): Promise<SystemStatus['ai']> => {
      const client = registry.ai;
      if (!client) return { inUse: 'none', message: 'No model is set up' };
      if (cachedAi?.client === client && now() - cachedAi.at < aiCacheMs) {
        return settled(cachedAi.result);
      }
      const result = checkAi(client);
      const entry = { client, at: now(), result };
      cachedAi = entry;
      void result.catch(() => {
        if (cachedAi === entry) cachedAi = undefined;
      });
      return settled(result);
    };

    // With the health feature, the download folders too, each marked when its disk is low.
    const disks = async () => {
      const health = app.hasDecorator('health') ? app.health : undefined;
      const measured = await measureDisks([
        config.dataDir,
        ...config.mediaRoots,
        ...readSettings(database).mediaFolders.map(({ path }) => path),
        ...(health?.diskFolders().map(({ path }) => path) ?? []),
      ]);
      return health ? health.markDisks(measured) : measured;
    };

    jobs.every(diskSpaceEveryMs, {
      name: 'system.disk-space',
      run: async () => {
        events.publish({ type: 'disk_space', disks: await disks() });
      },
    });

    route(systemRoutes.status).handle(async () => {
      const { tailscale } = readSettings(database).addresses;
      // The AI check can take up to 10 seconds, so it runs alongside the others.
      const [found, tailscaleCheck, ai] = await Promise.all([
        checkTools(),
        tailscale === undefined ? undefined : checkAddress(tailscale),
        aiStatus(),
      ]);
      // A missing tool is also logged, once each time it goes missing.
      if (found !== lastTools) {
        for (const [name, result] of Object.entries(found)) {
          if (!result.ok && lastTools?.[name as keyof ToolChecks].ok !== false) {
            log.warn({ tool: name }, result.message ?? `${name} is missing`);
          }
        }
        lastTools = found;
      }
      const checks = app.hasDecorator('downloadClientChecks')
        ? app.downloadClientChecks.status()
        : {};
      return {
        version: serverVersion,
        startedAt,
        ...checks,
        ...(tailscaleCheck && { tailscale: tailscaleCheck }),
        ai,
        disks: await disks(),
        tools: found,
        ...(app.hasDecorator('libraryScan') && { libraryScan: app.libraryScan.status() }),
      };
    });
  });

export default createSystemFeature();
