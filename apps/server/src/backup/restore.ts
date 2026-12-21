import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RestoreResult } from '@arrhub/contracts';
import SqliteDatabase from 'better-sqlite3';
import { deriveKey, verifyCheck } from './crypto.js';
import {
  configFile,
  databaseFile,
  knownMigrations,
  readManifest,
  restoreProblem,
} from './manifest.js';
import { openConfigSecrets, openDatabaseSecrets, parseConfigText } from './secrets.js';

/** This server can't restore the backup, such as one from a newer version. */
export class RestoreRefusedError extends Error {
  override readonly name = 'RestoreRefusedError';
}

/** Where a restored database waits for the server to start again. */
export const pendingFolder = (dataDir: string): string => join(dataDir, 'restore-pending');
const pendingDatabase = (dataDir: string) => join(pendingFolder(dataDir), databaseFile);
/** The live database, as the server opens it. */
export const databasePath = (dataDir: string): string => join(dataDir, databaseFile);
export const beforeRestoreSuffix = '.before-restore';

export const isRestorePending = (dataDir: string): boolean => existsSync(pendingDatabase(dataDir));

export interface RestoreOptions {
  /** The backup's own folder. */
  backup: string;
  dataDir: string;
  /** Where the server reads its config file. */
  configPath: string;
  serverVersion: string;
  /** Opens the sealed secrets. Without it, they are left out. */
  passphrase?: string | undefined;
}

/** Writes a file whole or not at all. */
const replaceFile = (path: string, content: string) => {
  const temporary = `${path}.restoring`;
  writeFileSync(temporary, content, { mode: 0o600 });
  renameSync(temporary, path);
};

/**
 * Checks a backup and gets it ready. The database can't be swapped under the running server, so it
 * waits in the data folder until `applyPendingRestore` runs at the next start. The config file is
 * only read at start, so it is replaced now, keeping the old one as `config.json.before-restore`.
 */
export const prepareRestore = async ({
  backup,
  dataDir,
  configPath,
  serverVersion,
  passphrase,
}: RestoreOptions): Promise<RestoreResult> => {
  const manifest = readManifest(backup);
  const problem = restoreProblem(manifest, serverVersion, knownMigrations());
  if (problem) throw new RestoreRefusedError(problem);

  let key: Buffer | undefined;
  if (manifest.encryption && passphrase !== undefined) {
    key = await deriveKey(passphrase, manifest.encryption.kdf);
    // Before anything changes.
    verifyCheck(key, manifest.encryption.check);
  }

  const folder = pendingFolder(dataDir);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const leftOut = [...manifest.leftOut];
  try {
    // Named as complete only once it is, so a start never swaps in half a file.
    const partial = `${pendingDatabase(dataDir)}.partial`;
    copyFileSync(join(backup, databaseFile), partial);
    const db = new SqliteDatabase(partial);
    try {
      db.pragma('journal_mode = DELETE');
      leftOut.push(...openDatabaseSecrets(db, key));
      const check = db.pragma('integrity_check', { simple: true });
      if (check !== 'ok') throw new RestoreRefusedError('The database in the backup is damaged');
    } finally {
      db.close();
    }

    let config: string | undefined;
    if (manifest.hasConfig) {
      const text = await readFile(join(backup, configFile), 'utf8');
      const opened = openConfigSecrets(parseConfigText(text), key);
      leftOut.push(...opened.leftOut);
      config = `${JSON.stringify(opened.config, null, 2)}\n`;
    }

    renameSync(partial, pendingDatabase(dataDir));
    if (config !== undefined) {
      if (existsSync(configPath)) copyFileSync(configPath, `${configPath}${beforeRestoreSuffix}`);
      replaceFile(configPath, config);
    }
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }

  return {
    restartNeeded: true,
    secretsRestored: leftOut.length === 0,
    leftOut,
    message:
      leftOut.length === 0
        ? 'Restart ArrHub to finish the restore'
        : 'Restart ArrHub to finish the restore. Enter the passwords and keys it left out again afterwards',
  };
};

/** Writes what the WAL holds into the database file, so the file alone is the whole database. */
const checkpoint = (path: string): boolean => {
  try {
    const db = new SqliteDatabase(path);
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      // The last connection to close removes the -wal and -shm files.
      db.close();
    }
    return true;
  } catch {
    return false;
  }
};

/**
 * Swaps in a restored database before the server opens it. The old one is kept as
 * `arrhub.db.before-restore`. Returns whether there was one to swap in.
 */
export const applyPendingRestore = (dataDir: string): boolean => {
  const pending = pendingDatabase(dataDir);
  if (!existsSync(pending)) return false;
  const live = databasePath(dataDir);
  const kept = `${live}${beforeRestoreSuffix}`;
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${kept}${suffix}`, { force: true });
  if (existsSync(live)) {
    checkpoint(live);
    // A WAL that couldn't be checkpointed goes with its file, so nothing in it is lost.
    for (const suffix of ['', '-wal', '-shm']) {
      if (existsSync(`${live}${suffix}`)) renameSync(`${live}${suffix}`, `${kept}${suffix}`);
    }
  }
  renameSync(pending, live);
  rmSync(pendingFolder(dataDir), { recursive: true, force: true });
  return true;
};
