import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAddressCheck } from '@arrhub/access';
import type { AddressCheckOptions } from '@arrhub/access';
import { systemRoutes } from '@arrhub/contracts';
import type { AiSettings, SystemStatus } from '@arrhub/contracts';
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

/** What the AI settings say will be used. Whether the model answers is the AI feature's to say. */
const aiStatus = (settings: AiSettings | undefined): SystemStatus['ai'] => {
  if (settings?.local) return { inUse: 'local' };
  if (settings?.fallback === 'frontier' && settings.frontier) {
    return { inUse: 'frontier', message: 'No local model is set up' };
  }
  return { inUse: 'none', message: 'No model is set up' };
};

export interface SystemOptions {
  tools?: ToolOptions;
  /** For the check of the saved Tailscale address. */
  remote?: AddressCheckOptions;
  version?: string;
}

/** The system status, and the `disk_space` event. */
export const createSystemFeature = ({
  tools = {},
  remote = {},
  version,
}: SystemOptions = {}): Feature =>
  defineFeature(({ route, app, database, config, events, jobs, log }) => {
    const startedAt = new Date().toISOString();
    const serverVersion = version ?? readVersion();
    const checkTools = createToolChecks(tools);
    const checkAddress = createAddressCheck(remote);
    let lastTools: ToolChecks | undefined;

    const disks = () =>
      measureDisks([
        config.dataDir,
        ...config.mediaRoots,
        ...readSettings(database).mediaFolders.map(({ path }) => path),
      ]);

    jobs.every(diskSpaceEveryMs, {
      name: 'system.disk-space',
      run: async () => {
        events.publish({ type: 'disk_space', disks: await disks() });
      },
    });

    route(systemRoutes.status).handle(async () => {
      const { tailscale } = readSettings(database).addresses;
      const [found, tailscaleCheck] = await Promise.all([
        checkTools(),
        tailscale === undefined ? undefined : checkAddress(tailscale),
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
        ai: aiStatus(database.ai.get()),
        disks: await disks(),
        tools: found,
        ...(app.hasDecorator('libraryScan') && { libraryScan: app.libraryScan.status() }),
      };
    });
  });

export default createSystemFeature();
