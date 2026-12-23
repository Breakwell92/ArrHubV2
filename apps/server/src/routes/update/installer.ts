import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UpdateInstallSchema } from '@arrhub/contracts';
import type { CheckResult, UpdateInstall } from '@arrhub/contracts';

// Longer than systemd takes to start the updater.
export const startWithinMs = 30_000;
// Longer than the updater may run: see TimeoutStartSec in deploy/updates.sh.
export const finishWithinMs = 35 * 60_000;

export interface InstallerOptions {
  /** Where the updater says how it is going. deploy/updates.sh makes it, and only root writes there. */
  statusDir?: string;
  now?: () => number;
}

/**
 * Asks for an update and follows it. This service can't replace itself: it only touches a file in
 * its data folder, which systemd watches. The updater that then starts, `deploy/update-latest.js`,
 * runs as root and never reads the file, so all this can ask for is the latest official release.
 */
export const createInstaller = (
  dataDir: string,
  { statusDir = '/var/lib/arrhub-update', now = Date.now }: InstallerOptions = {},
) => {
  let requestedAt: number | undefined;

  const saved = (): UpdateInstall | undefined => {
    try {
      const file = readFileSync(join(statusDir, 'status.json'), 'utf8');
      return UpdateInstallSchema.safeParse(JSON.parse(file)).data;
    } catch {
      // Nothing was installed this way yet.
      return undefined;
    }
  };

  const status = (): UpdateInstall | undefined => {
    const last = saved();
    if (requestedAt !== undefined && (!last || Date.parse(last.at) < requestedAt)) {
      const at = new Date(requestedAt).toISOString();
      if (now() - requestedAt < startWithinMs) return { state: 'waiting', at };
      return {
        state: 'failed',
        at,
        message:
          "The updater didn't start. On the server, see: systemctl status arrhub-update.path",
      };
    }
    const running = last?.state === 'downloading' || last?.state === 'installing';
    if (last && running && now() - Date.parse(last.at) > finishWithinMs) {
      return {
        ...last,
        state: 'failed',
        message: 'The update stopped halfway. On the server, see: journalctl -u arrhub-update',
      };
    }
    return last;
  };

  return {
    check: (): CheckResult =>
      existsSync(statusDir)
        ? { ok: true }
        : {
            ok: false,
            message:
              process.platform === 'linux'
                ? 'Updating from here is not turned on. Run this once on the server: sudo /opt/arrhub/updates.sh'
                : 'Updating from here only works on a Linux server.',
          },
    status,
    isBusy: (): boolean => {
      const state = status()?.state;
      return state === 'waiting' || state === 'downloading' || state === 'installing';
    },
    request: (): void => {
      const at = now();
      writeFileSync(join(dataDir, 'update-request'), `${new Date(at).toISOString()}\n`);
      requestedAt = at;
    },
  };
};
