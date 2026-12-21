import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupSecretsSchema, BackupNameSchema } from '@arrhub/contracts';
import { migrateDatabase, openDatabase } from '@arrhub/db';
import SqliteDatabase from 'better-sqlite3';
import { z } from 'zod';
import { KdfSchema } from './crypto.js';

export const manifestFile = 'manifest.json';
export const databaseFile = 'arrhub.db';
export const configFile = 'config.json';
/** The manifest format this server writes, and the newest it reads. */
export const manifestFormat = 1;

export const ManifestSchema = z.object({
  format: z.number().int().min(1),
  name: BackupNameSchema,
  createdAt: z.iso.datetime({ offset: true }),
  serverVersion: z.string().min(1),
  /** The database migrations it has had, oldest first. */
  migrations: z.array(z.string().min(1)),
  trigger: z.enum(['manual', 'scheduled']),
  secrets: BackupSecretsSchema,
  /** Present when the secrets are sealed: how to make the key, and a value to check it with. */
  encryption: z
    .strictObject({ kdf: KdfSchema, cipher: z.literal('aes-256-gcm'), check: z.string() })
    .optional(),
  /** The secrets a backup without a passphrase left out. */
  leftOut: z.array(z.string()).default([]),
  hasConfig: z.boolean(),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export const readManifest = (folder: string): Manifest =>
  ManifestSchema.parse(JSON.parse(readFileSync(join(folder, manifestFile), 'utf8')));

/** The migrations a database has had, by name. None for a database that never had one. */
export const appliedMigrations = (db: SqliteDatabase.Database): string[] => {
  const table = db
    .prepare("select 1 from sqlite_master where type = 'table' and name = '__drizzle_migrations'")
    .get();
  if (!table) return [];
  return (
    db.prepare('select name from __drizzle_migrations order by id').all() as {
      name: string | null;
    }[]
  ).flatMap(({ name }) => name ?? []);
};

let known: ReadonlySet<string> | undefined;

/** Every migration this server has, found by migrating an empty database once. */
export const knownMigrations = (): ReadonlySet<string> => {
  if (known) return known;
  const folder = mkdtempSync(join(tmpdir(), 'arrhub-migrations-'));
  try {
    const path = join(folder, 'empty.db');
    const database = openDatabase(path);
    try {
      migrateDatabase(database);
    } finally {
      database.close();
    }
    const db = new SqliteDatabase(path, { readonly: true });
    try {
      known = new Set(appliedMigrations(db));
    } finally {
      db.close();
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  return known;
};

const parseVersion = (version: string) => {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(version);
  if (!match) return undefined;
  return { parts: [match[1], match[2], match[3]].map(Number), pre: match[4] };
};

/**
 * Below 0 when `left` is older, above when newer. Undefined when either isn't a version, such as
 * a build without one. A pre-release comes before its release.
 */
export const compareVersions = (left: string, right: string): number | undefined => {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return undefined;
  for (let index = 0; index < 3; index += 1) {
    const difference = (a.parts[index] ?? 0) - (b.parts[index] ?? 0);
    if (difference !== 0) return difference;
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === undefined) return 1;
  if (b.pre === undefined) return -1;
  return a.pre.localeCompare(b.pre, 'en', { numeric: true });
};

/**
 * Why this server can't restore a backup, or undefined when it can. A newer server or a migration
 * this one doesn't have would leave tables it can't read. An older one is fine: the server
 * migrates it when it starts.
 */
export const restoreProblem = (
  manifest: Pick<Manifest, 'format' | 'serverVersion' | 'migrations'>,
  serverVersion: string,
  migrations: ReadonlySet<string>,
): string | undefined => {
  if (manifest.format > manifestFormat) {
    return 'It was made by a newer ArrHub, in a format this server cannot read';
  }
  if ((compareVersions(manifest.serverVersion, serverVersion) ?? 0) > 0) {
    return `It was made by ArrHub ${manifest.serverVersion}, which is newer than this server (${serverVersion})`;
  }
  const unknown = manifest.migrations.filter((name) => !migrations.has(name));
  if (unknown.length > 0) {
    return `Its database has changes this server doesn't know: ${unknown.join(', ')}`;
  }
  return undefined;
};
