import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openDatabase } from '@arrhub/db';
import { ConfigError, loadConfig } from '../config/config.js';
import {
  configPathOf,
  createBackup,
  listBackups,
  pruneBackups,
  readServerVersion,
} from './backup.js';
import { manifestFile } from './manifest.js';
import { databasePath, prepareRestore } from './restore.js';
import { createBackupService, defaultBackupSettings } from './service.js';

export const usage = `arrhub-backup: back up and restore ArrHub's database and config file.

  backup [--to <folder>] [--keep <n>]   Back up now. The folder and number to keep are the ones
                                        saved in Settings unless given.
  list [--from <folder>]                List the backups, newest first.
  restore <name or folder> [--from <folder>]
                                        Get a backup ready. It is swapped in when ArrHub next
                                        starts, and the old database is kept beside it.

It reads the same ARRHUB_* settings as the server, so run it as the server's user with the same
environment. The passphrase that seals passwords and keys comes from ARRHUB_BACKUP_PASSPHRASE, or
the first line of standard input with --passphrase-stdin. Without one, a backup leaves them out,
and a restore brings back everything else.
`;

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
  /** The whole of standard input, read only when --passphrase-stdin asks for it. */
  readStdin: () => Promise<string>;
}

const options = {
  to: { type: 'string' },
  from: { type: 'string' },
  keep: { type: 'string' },
  'passphrase-stdin': { type: 'boolean' },
  help: { type: 'boolean' },
} as const;

const formatSize = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`;

/** Runs one command. Returns the exit code. */
export const runCli = async (
  args: string[],
  env: NodeJS.ProcessEnv,
  io: CliIo,
  version = readServerVersion(),
): Promise<number> => {
  let parsed;
  try {
    parsed = parseArgs({ args, options, allowPositionals: true });
  } catch (error) {
    // A refused restore or a wrong passphrase says why in its message.
    io.err(error instanceof Error ? error.message : String(error));
    io.err(usage);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, target, ...extra] = positionals;
  if (values.help || command === undefined || extra.length > 0) {
    (values.help ? io.out : io.err)(usage);
    return values.help ? 0 : 2;
  }

  let config;
  try {
    config = loadConfig(env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    io.err(error.message);
    return 1;
  }
  const { dataDir } = config;
  const configPath = configPathOf(env, dataDir);
  const live = databasePath(dataDir);

  const passphrase = async (): Promise<string | undefined> => {
    if (values['passphrase-stdin']) {
      const line = (await io.readStdin()).split(/\r?\n/)[0] ?? '';
      if (line === '') throw new Error('Standard input had no passphrase');
      return line;
    }
    return env.ARRHUB_BACKUP_PASSPHRASE || undefined;
  };

  /** The saved settings, or the defaults when the database can't be read. */
  const saved = () => {
    if (!existsSync(live)) return defaultBackupSettings(dataDir);
    try {
      const database = openDatabase(live);
      try {
        return createBackupService({
          database,
          dataDir,
          configPath,
          serverVersion: version,
        }).settings();
      } finally {
        database.close();
      }
    } catch {
      return defaultBackupSettings(dataDir);
    }
  };
  const folderOf = (given: string | undefined) => (given ? resolve(given) : saved().folder);

  try {
    switch (command) {
      case 'backup': {
        if (!existsSync(live)) {
          io.err(`There is no database at ${live}`);
          return 1;
        }
        const settings = saved();
        const folder = folderOf(values.to);
        const keep = values.keep === undefined ? settings.keep : Number(values.keep);
        if (!Number.isInteger(keep) || keep < 1) {
          io.err('--keep must be a whole number of at least 1');
          return 2;
        }
        const secret = await passphrase();
        // Safe while the server runs: SQLite's online backup copies a consistent snapshot.
        const database = openDatabase(live);
        try {
          const info = await createBackup({
            database,
            folder,
            configPath,
            serverVersion: version,
            passphrase: secret,
            trigger: 'manual',
          });
          const deleted = await pruneBackups(folder, keep);
          io.out(`Backed up to ${join(folder, info.name)} (${formatSize(info.sizeBytes)})`);
          if (info.secrets === 'left_out') {
            io.out('Passwords and keys were left out, as there was no passphrase.');
          }
          if (deleted.length > 0) io.out(`Deleted ${String(deleted.length)} older backups.`);
        } finally {
          database.close();
        }
        return 0;
      }
      case 'list': {
        const folder = folderOf(values.from);
        const backups = await listBackups(folder, version);
        if (backups.length === 0) io.out(`No backups in ${folder}`);
        for (const backup of backups) {
          const notes = [
            backup.createdAt,
            `ArrHub ${backup.serverVersion}`,
            `secrets ${backup.secrets.replace('_', ' ')}`,
            formatSize(backup.sizeBytes),
            ...(backup.problem ? [`can't restore: ${backup.problem}`] : []),
          ];
          io.out(`${backup.name}  ${notes.join(', ')}`);
        }
        return 0;
      }
      case 'restore': {
        if (target === undefined) {
          io.err('Name the backup to restore, or give its folder');
          return 2;
        }
        const folder =
          isAbsolute(target) || existsSync(join(target, manifestFile))
            ? resolve(target)
            : join(folderOf(values.from), target);
        if (!existsSync(join(folder, manifestFile))) {
          io.err(`There is no backup at ${folder}`);
          return 1;
        }
        const result = await prepareRestore({
          backup: folder,
          dataDir,
          configPath,
          serverVersion: version,
          passphrase: await passphrase(),
        });
        io.out(`Restoring ${folder}`);
        for (const label of result.leftOut) io.out(`  Left out: ${label}`);
        io.out(
          'Start ArrHub, or restart it if it is running, to finish. The old database is kept as arrhub.db.before-restore.',
        );
        return 0;
      }
      default:
        io.err(`There is no command ${command}`);
        io.err(usage);
        return 2;
    }
  } catch (error) {
    // A refused restore or a wrong passphrase says why in its message.
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
};
