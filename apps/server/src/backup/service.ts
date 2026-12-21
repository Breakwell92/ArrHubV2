import { join } from 'node:path';
import { BackupSettingsSchema } from '@arrhub/contracts';
import type { BackupInfo, BackupOverview, BackupSettings, RestoreResult } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import { z } from 'zod';
import { createBackup, listBackups, pruneBackups } from './backup.js';
import { isRestorePending, prepareRestore } from './restore.js';

const settingsKey = 'backup';
const lastRunKey = 'backup.lastRun';

const LastRunSchema = z.object({
  at: z.iso.datetime({ offset: true }),
  ok: z.boolean(),
  message: z.string().min(1).optional(),
});
type LastRun = z.infer<typeof LastRunSchema>;

/** A backup is already being made. */
export class BackupBusyError extends Error {
  override readonly name = 'BackupBusyError';
  constructor() {
    super('A backup is already being made');
  }
}

export interface BackupServiceOptions {
  database: Database;
  dataDir: string;
  configPath: string;
  serverVersion: string;
  now?: () => Date;
}

export const defaultBackupSettings = (dataDir: string): BackupSettings => ({
  enabled: true,
  folder: join(dataDir, 'backups'),
  intervalHours: 24,
  keep: 7,
});

/**
 * Backups for the running server: the settings, a passphrase held in memory for this session,
 * making one now or on schedule, and getting one ready to restore.
 */
export const createBackupService = ({
  database,
  dataDir,
  configPath,
  serverVersion,
  now = () => new Date(),
}: BackupServiceOptions) => {
  // Never stored. Gone when the server stops, so scheduled backups then leave secrets out.
  let sessionPassphrase: string | undefined;
  let running: Promise<BackupInfo> | undefined;

  const settings = (): BackupSettings =>
    database.settings.get(settingsKey, BackupSettingsSchema) ?? defaultBackupSettings(dataDir);
  const lastRun = (): LastRun | undefined => database.settings.get(lastRunKey, LastRunSchema);

  const backUp = (trigger: 'manual' | 'scheduled', passphrase?: string): Promise<BackupInfo> => {
    if (running) return Promise.reject(new BackupBusyError());
    const { folder, keep } = settings();
    const at = now();
    const work = (async () => {
      try {
        const info = await createBackup({
          database,
          folder,
          configPath,
          serverVersion,
          passphrase: passphrase ?? sessionPassphrase,
          trigger,
          now: at,
        });
        await pruneBackups(folder, keep);
        database.settings.set(lastRunKey, { at: at.toISOString(), ok: true });
        return info;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        database.settings.set(lastRunKey, { at: at.toISOString(), ok: false, message });
        throw error;
      } finally {
        running = undefined;
      }
    })();
    running = work;
    return work;
  };

  return {
    settings,
    saveSettings: (next: BackupSettings) => {
      database.settings.set(settingsKey, BackupSettingsSchema.parse(next));
    },
    /** Null forgets it. */
    setSessionPassphrase: (passphrase: string | null) => {
      sessionPassphrase = passphrase ?? undefined;
    },
    overview: async (): Promise<BackupOverview> => {
      const current = settings();
      const last = lastRun();
      return {
        settings: current,
        hasSessionPassphrase: sessionPassphrase !== undefined,
        restorePending: isRestorePending(dataDir),
        ...(last && { lastRun: last }),
        backups: await listBackups(current.folder, serverVersion),
      };
    },
    backUpNow: (passphrase?: string) => backUp('manual', passphrase),
    /** Makes a backup when one is due. Returns it, or undefined when none was due. */
    runScheduled: async (): Promise<BackupInfo | undefined> => {
      const { enabled, intervalHours } = settings();
      if (!enabled || running) return undefined;
      const last = Date.parse(lastRun()?.at ?? '');
      if (!Number.isNaN(last) && now().getTime() - last < intervalHours * 3_600_000) {
        return undefined;
      }
      return backUp('scheduled');
    },
    restore: (name: string, passphrase?: string): Promise<RestoreResult> =>
      prepareRestore({
        backup: join(settings().folder, name),
        dataDir,
        configPath,
        serverVersion,
        passphrase,
      }),
  };
};
export type BackupService = ReturnType<typeof createBackupService>;
