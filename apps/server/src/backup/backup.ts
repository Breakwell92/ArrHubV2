import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BackupNameSchema } from '@arrhub/contracts';
import type { BackupInfo } from '@arrhub/contracts';
import type { Database } from '@arrhub/db';
import SqliteDatabase from 'better-sqlite3';
import { z } from 'zod';
import { deriveKey, makeCheck, newKdf } from './crypto.js';
import {
  appliedMigrations,
  configFile,
  databaseFile,
  knownMigrations,
  manifestFile,
  manifestFormat,
  readManifest,
  restoreProblem,
} from './manifest.js';
import type { Manifest } from './manifest.js';
import { parseConfigText, sealConfigSecrets, sealDatabaseSecrets } from './secrets.js';

/** The config file the server reads: ARRHUB_CONFIG, or config.json in the data folder. */
export const configPathOf = (env: NodeJS.ProcessEnv, dataDir: string): string =>
  env.ARRHUB_CONFIG ? resolve(env.ARRHUB_CONFIG) : join(dataDir, 'config.json');

/** This server's version, from its package.json. `unknown` when a build has none. */
export const readServerVersion = (): string => {
  try {
    // The same from src/backup and dist/backup.
    const text = readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8');
    return z.object({ version: z.string().min(1) }).parse(JSON.parse(text)).version;
  } catch {
    return 'unknown';
  }
};

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

/** Such as `arrhub-backup-20261221-072233-123`, in UTC, so names sort by time. */
export const backupNameAt = (date: Date): string =>
  `arrhub-backup-${String(date.getUTCFullYear())}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}-${pad(date.getUTCMilliseconds(), 3)}`;

const isBackupName = (name: string) => BackupNameSchema.safeParse(name).success;
// Written under this name, and renamed when complete, so a half-made backup is never listed.
const partialName = (name: string) => `.${name}.partial`;
const isPartial = (name: string) => name.startsWith('.') && name.endsWith('.partial');

export interface CreateBackupOptions {
  database: Database;
  /** Where the backup folder goes. Made if needed. */
  folder: string;
  /** The config file to include, if it exists. */
  configPath: string;
  serverVersion: string;
  /** Seals the secrets. Without one, they are left out. */
  passphrase?: string | undefined;
  trigger: 'manual' | 'scheduled';
  now?: Date | undefined;
}

/**
 * Backs up the database while it stays in use, with SQLite's online backup, and the config file.
 * In the copy, each secret is sealed with a key made from the passphrase, or cleared without one.
 */
export const createBackup = async ({
  database,
  folder,
  configPath,
  serverVersion,
  passphrase,
  trigger,
  now = new Date(),
}: CreateBackupOptions): Promise<BackupInfo> => {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const name = backupNameAt(now);
  const target = join(folder, name);
  if (existsSync(target)) throw new Error(`There is already a backup named ${name}`);
  const partial = join(folder, partialName(name));
  await rm(partial, { recursive: true, force: true });
  await mkdir(partial, { mode: 0o700 });
  try {
    const kdf = passphrase === undefined ? undefined : newKdf();
    const key = kdf && passphrase !== undefined ? await deriveKey(passphrase, kdf) : undefined;

    const copyPath = join(partial, databaseFile);
    await database.backup(copyPath);
    const copy = new SqliteDatabase(copyPath);
    let found: string[];
    let migrations: string[];
    try {
      // One self-contained file, with no -wal beside it.
      copy.pragma('journal_mode = DELETE');
      migrations = appliedMigrations(copy);
      found = sealDatabaseSecrets(copy, key);
    } finally {
      copy.close();
    }

    let hasConfig = false;
    if (existsSync(configPath)) {
      const sealed = sealConfigSecrets(parseConfigText(await readFile(configPath, 'utf8')), key);
      found = [...found, ...sealed.labels];
      await writeFile(join(partial, configFile), `${JSON.stringify(sealed.config, null, 2)}\n`, {
        mode: 0o600,
      });
      hasConfig = true;
    }

    const manifest: Manifest = {
      format: manifestFormat,
      name,
      createdAt: now.toISOString(),
      serverVersion,
      migrations,
      trigger,
      secrets: found.length === 0 ? 'none' : key ? 'encrypted' : 'left_out',
      ...(kdf &&
        key && { encryption: { kdf, cipher: 'aes-256-gcm' as const, check: makeCheck(key) } }),
      leftOut: key ? [] : found,
      hasConfig,
    };
    await writeFile(join(partial, manifestFile), `${JSON.stringify(manifest, null, 2)}\n`);
    await rename(partial, target);
  } catch (error) {
    await rm(partial, { recursive: true, force: true });
    throw error;
  }
  return infoOf(target, readManifest(target), serverVersion, knownMigrations());
};

const folderSize = (folder: string) =>
  [databaseFile, configFile, manifestFile]
    .map((file) => join(folder, file))
    .filter((path) => existsSync(path))
    .reduce((total, path) => total + statSync(path).size, 0);

const infoOf = (
  folder: string,
  manifest: Manifest,
  serverVersion: string,
  migrations: ReadonlySet<string>,
): BackupInfo => {
  const migration = manifest.migrations.at(-1);
  const problem = restoreProblem(manifest, serverVersion, migrations);
  return {
    name: manifest.name,
    createdAt: manifest.createdAt,
    serverVersion: manifest.serverVersion,
    ...(migration !== undefined && { migration }),
    trigger: manifest.trigger,
    secrets: manifest.secrets,
    hasConfig: manifest.hasConfig,
    sizeBytes: folderSize(folder),
    ...(problem !== undefined && { problem }),
  };
};

/** The backups in a folder, newest first. Anything else there is left alone and not listed. */
export const listBackups = async (folder: string, serverVersion: string): Promise<BackupInfo[]> => {
  if (!existsSync(folder)) return [];
  const migrations = knownMigrations();
  const names = (await readdir(folder)).filter(isBackupName).sort().reverse();
  const backups: BackupInfo[] = [];
  for (const name of names) {
    const path = join(folder, name);
    try {
      if (!(await stat(path)).isDirectory()) continue;
      const manifest = readManifest(path);
      if (manifest.name !== name) continue;
      backups.push(infoOf(path, manifest, serverVersion, migrations));
    } catch {
      // A folder with that name but no readable manifest isn't one of ours to show.
    }
  }
  return backups;
};

/** Deletes all but the newest `keep` backups, and any left half-made. Returns what it deleted. */
export const pruneBackups = async (folder: string, keep: number): Promise<string[]> => {
  if (!existsSync(folder)) return [];
  const entries = await readdir(folder);
  const old = entries
    .filter((name) => isBackupName(name) && existsSync(join(folder, name, manifestFile)))
    .sort()
    .reverse()
    .slice(keep);
  // Not one another process may be writing now.
  const stale = Date.now() - 60 * 60_000;
  const partial = entries.filter(
    (name) =>
      isPartial(name) &&
      isBackupName(name.slice(1, -'.partial'.length)) &&
      statSync(join(folder, name)).mtimeMs < stale,
  );
  for (const name of [...old, ...partial]) {
    await rm(join(folder, name), { recursive: true, force: true });
  }
  return old;
};
