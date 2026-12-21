import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { backupRoutes, BackupSettingsSchema, problemTypes } from '@arrhub/contracts';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail, ProblemError } from '../../app/problem.js';
import { configPathOf, readServerVersion } from '../../backup/backup.js';
import { WrongPassphraseError } from '../../backup/crypto.js';
import { RestoreRefusedError } from '../../backup/restore.js';
import { BackupBusyError, createBackupService } from '../../backup/service.js';

/** How often the schedule is checked. A backup runs when its interval has passed. */
export const backupCheckEveryMs = 15 * 60_000;

export interface BackupFeatureOptions {
  version?: string;
  /** The config file to back up and restore. Where the server reads it, unless given. */
  configPath?: string;
}

const invalidFolder = (message: string) =>
  new ProblemError({
    type: problemTypes.validationFailed,
    title: 'The request is not valid',
    status: 400,
    errors: [{ path: 'body.folder', message }],
  });

const checkFolder = async (folder: string) => {
  if (!isAbsolute(folder)) throw invalidFolder('use a full path, such as /srv/backups/arrhub');
  try {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await access(folder, constants.W_OK);
  } catch {
    throw invalidFolder("ArrHub can't write to this folder");
  }
};

const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/**
 * Backups of the database and config file, now and on a schedule, and restoring one. A restore
 * finishes when the server starts again, as the database can't be swapped while it is open.
 */
export const createBackupFeature = ({ version, configPath }: BackupFeatureOptions = {}): Feature =>
  defineFeature(({ route, database, config, jobs, log }) => {
    const service = createBackupService({
      database,
      dataDir: config.dataDir,
      configPath: configPath ?? configPathOf(process.env, config.dataDir),
      serverVersion: version ?? readServerVersion(),
    });

    route(backupRoutes.get).handle(() => service.overview());

    route(backupRoutes.updateSettings).handle(async ({ body: { passphrase, ...changes } }) => {
      const given = Object.entries(changes).filter(([, value]) => value !== undefined);
      const next = BackupSettingsSchema.parse({
        ...service.settings(),
        ...Object.fromEntries(given),
      });
      if (changes.folder !== undefined) await checkFolder(next.folder);
      service.saveSettings(next);
      if (passphrase !== undefined) service.setSessionPassphrase(passphrase);
      return service.overview();
    });

    route(backupRoutes.create).handle(async ({ body }) => {
      try {
        return await service.backUpNow(body.passphrase);
      } catch (error) {
        if (error instanceof BackupBusyError) return fail(409, error.message);
        log.error({ err: error }, 'the backup failed');
        const reason = error instanceof Error ? error.message : String(error);
        throw new ProblemError({
          type: 'about:blank',
          title: 'The backup failed',
          status: 422,
          detail: `The backup failed: ${reason}`,
        });
      }
    });

    route(backupRoutes.restore).handle(async ({ params, body }) => {
      try {
        const result = await service.restore(params.name, body.passphrase);
        log.info(
          { backup: params.name, secretsRestored: result.secretsRestored },
          'a restore is ready for the next start',
        );
        return result;
      } catch (error) {
        if (isMissing(error)) return fail(404, 'There is no such backup');
        if (error instanceof RestoreRefusedError) {
          throw new ProblemError({
            type: 'about:blank',
            title: "This backup can't be restored",
            status: 409,
            detail: error.message,
          });
        }
        if (error instanceof WrongPassphraseError) {
          throw new ProblemError({
            type: 'about:blank',
            title: 'The passphrase is wrong',
            status: 422,
            detail: error.message,
          });
        }
        throw error;
      }
    });

    jobs.every(backupCheckEveryMs, {
      name: 'backup.scheduled',
      run: async ({ log: jobLog }) => {
        const made = await service.runScheduled();
        if (made) jobLog.info({ backup: made.name, secrets: made.secrets }, 'backed up');
      },
    });
  });

export default createBackupFeature();
