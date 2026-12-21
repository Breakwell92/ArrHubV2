import type {
  BackupInfo,
  BackupOverview,
  BackupSettings,
  RestoreResult,
  RouteInput,
  Routes,
} from '@arrhub/contracts';
import { BackupSettingsSchema } from '@arrhub/contracts';
import { fail, ProblemError } from './problem.js';

type Input<Name extends keyof Routes['backup']> = RouteInput<Routes['backup'][Name]>;

/** The passphrase the mock's encrypted backups were made with. */
export const mockBackupPassphrase = 'correct horse battery';

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const nameAt = (iso: string) => {
  const [date = '', time = ''] = iso.replace(/[-:]/g, '').split('T');
  return `arrhub-backup-${date}-${time.slice(0, 6)}-${time.slice(7, 10)}`;
};

const seedBackup = (hours: number, overrides: Partial<BackupInfo> = {}): BackupInfo => {
  const createdAt = hoursAgo(hours);
  return {
    name: nameAt(createdAt),
    createdAt,
    serverVersion: '2.0.0-mock',
    migration: '20261220224158_import_results',
    trigger: 'scheduled',
    secrets: 'encrypted',
    hasConfig: true,
    sizeBytes: 4_718_592,
    ...overrides,
  };
};

/** Backups in an example folder, with a schedule, kept in memory until the page reloads. */
export const createMockBackups = () => {
  const state = {
    settings: {
      enabled: true,
      folder: '/srv/backups/arrhub',
      intervalHours: 24,
      keep: 7,
    } as BackupSettings,
    passphrase: undefined as string | undefined,
    restorePending: false,
    backups: [
      seedBackup(3),
      seedBackup(27, { secrets: 'left_out' }),
      seedBackup(51, { trigger: 'manual' }),
      seedBackup(75, {
        serverVersion: '2.1.0',
        problem: 'It was made by ArrHub 2.1.0, which is newer than this server (2.0.0-mock)',
      }),
    ],
  };

  const overview = (): BackupOverview => ({
    settings: state.settings,
    hasSessionPassphrase: state.passphrase !== undefined,
    restorePending: state.restorePending,
    lastRun: { at: state.backups[0]?.createdAt ?? hoursAgo(3), ok: true },
    backups: state.backups,
  });

  return {
    get: overview,
    updateSettings: ({ body: { passphrase, ...changes } }: Input<'updateSettings'>) => {
      state.settings = BackupSettingsSchema.parse({ ...state.settings, ...changes });
      if (passphrase !== undefined) state.passphrase = passphrase ?? undefined;
      return overview();
    },
    create: ({ body }: Input<'create'>): BackupInfo => {
      const passphrase = body.passphrase ?? state.passphrase;
      const backup = seedBackup(0, {
        trigger: 'manual',
        secrets: passphrase === undefined ? 'left_out' : 'encrypted',
      });
      state.backups = [backup, ...state.backups].slice(0, state.settings.keep);
      return backup;
    },
    restore: ({ params, body }: Input<'restore'>): RestoreResult => {
      const backup =
        state.backups.find(({ name }) => name === params.name) ??
        fail(404, 'There is no such backup');
      if (backup.problem) fail(409, backup.problem);
      const encrypted = backup.secrets === 'encrypted';
      if (encrypted && body.passphrase !== undefined && body.passphrase !== mockBackupPassphrase) {
        throw new ProblemError({
          type: 'about:blank',
          title: 'The passphrase is wrong',
          status: 422,
          detail: "The passphrase doesn't match the one this backup was made with",
        });
      }
      state.restorePending = true;
      const restored = encrypted && body.passphrase !== undefined;
      const leftOut =
        backup.secrets === 'none' || restored
          ? []
          : ['Download client password', 'API key of indexer Example Indexer'];
      return {
        restartNeeded: true,
        secretsRestored: restored,
        leftOut,
        message:
          leftOut.length === 0
            ? 'Restart ArrHub to finish the restore'
            : 'Restart ArrHub to finish the restore. Enter the passwords and keys it left out again afterwards',
      };
    },
  };
};
