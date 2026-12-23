import { IsoDateTimeSchema, ServerReleaseSchema, systemRoutes } from '@arrhub/contracts';
import type { ServerUpdate } from '@arrhub/contracts';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { readVersion } from '../system/version.js';
import { createInstaller } from './installer.js';
import type { InstallerOptions } from './installer.js';
import { findLatest, isNewer, ReleaseCheckError } from './release.js';
import type { Fetch } from './release.js';

export const checkEveryMs = 6 * 60 * 60_000;

const settingKey = 'update.latest';
const FoundSchema = z.object({ release: ServerReleaseSchema, checkedAt: IsoDateTimeSchema });

export interface UpdateOptions extends InstallerOptions {
  fetch?: Fetch;
  version?: string;
}

/** Looks for new releases on GitHub, and starts an update when an admin asks for it. */
export const createUpdateFeature = ({
  fetch: fetcher = fetch,
  version = readVersion(),
  ...installerOptions
}: UpdateOptions = {}): Feature =>
  defineFeature(({ route, app, config, database, events, jobs, log }) => {
    const installer = createInstaller(config.dataDir, installerOptions);
    const stopping = new AbortController();
    app.addHook('preClose', (done) => {
      stopping.abort();
      done();
    });
    let checkError: string | undefined;

    // Kept over restarts, as the next check can be hours away.
    const found = () => database.settings.get(settingKey, FoundSchema);

    const read = (): ServerUpdate => {
      const last = found();
      const install = installer.status();
      return {
        version,
        ...(last && { latest: last.release, checkedAt: last.checkedAt }),
        available: last !== undefined && isNewer(last.release.version, version),
        ...(checkError !== undefined && { checkError }),
        installer: installer.check(),
        ...(install && { install }),
      };
    };

    const check = async (): Promise<void> => {
      const before = found()?.release.version;
      try {
        const release = await findLatest(fetcher, stopping.signal);
        checkError = undefined;
        database.settings.set(settingKey, { release, checkedAt: new Date().toISOString() });
        if (release.version !== before && isNewer(release.version, version)) {
          events.publish({ type: 'update_available', version: release.version });
        }
      } catch (error) {
        if (!(error instanceof ReleaseCheckError)) throw error;
        if (stopping.signal.aborted) return;
        checkError = error.message;
        log.warn({ err: error }, 'could not look for a new release');
      }
    };

    jobs.every(checkEveryMs, { name: 'system.update-check', run: check });

    route(systemRoutes.update).handle(read);

    route(systemRoutes.checkUpdate).handle(async () => {
      await check();
      return read();
    });

    route(systemRoutes.installUpdate).handle(() => {
      const { ok, message } = installer.check();
      if (!ok) fail(409, message ?? 'This server can not update itself');
      if (installer.isBusy()) fail(409, 'An update is already on its way');
      const { available, latest } = read();
      if (!available) fail(409, 'ArrHub is already up to date');
      log.info({ from: version, to: latest?.version }, 'an admin asked for an update');
      installer.request();
      return read();
    });
  });

export default createUpdateFeature();
