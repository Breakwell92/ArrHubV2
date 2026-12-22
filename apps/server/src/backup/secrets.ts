import type SqliteDatabase from 'better-sqlite3';
import { isSealed, seal, unseal } from './crypto.js';

type Sqlite = SqliteDatabase.Database;

interface SecretColumn {
  table: string;
  column: string;
  /** The row's key, to update it. */
  key: string;
  /** Says which secret it is, such as `API key of indexer Nyaa`. */
  label: (row: Record<string, unknown>) => string;
}

/**
 * Every column that holds a password or key in plain text. A test fails when the database gains a
 * column whose name looks secret and that is in neither this list nor `notSecret`.
 */
export const secretColumns: readonly SecretColumn[] = [
  {
    table: 'indexers',
    column: 'api_key',
    key: 'id',
    label: (row) => `API key of indexer ${String(row.name)}`,
  },
  {
    table: 'download_client',
    column: 'password',
    key: 'id',
    label: () => 'Download client password',
  },
  {
    table: 'ai_endpoints',
    column: 'api_key',
    key: 'slot',
    label: (row) => `API key of the ${String(row.slot)} AI model`,
  },
];

/**
 * Secrets inside a feature's settings, which are JSON in the `settings` table. No test can find
 * these by name, so add one here when a feature keeps a key in its settings.
 */
export const secretSettings: readonly { setting: string; field: string; label: string }[] = [
  { setting: 'plex', field: 'token', label: 'Plex token' },
  { setting: 'feedback', field: 'apiKey', label: 'Linear API key' },
  { setting: 'push', field: 'privateKey', label: 'Notifications key' },
];

/** Columns whose names look secret but aren't: hashes, and keys that are names. */
export const notSecret: readonly string[] = [
  'device_tokens.token_hash',
  'invites.secret_hash',
  'members.password_hash',
  'members.name_key',
  'settings.key',
  'cache.key',
  'reputation.key',
];

type ConfigValues = Record<string, unknown>;

const isRecord = (value: unknown): value is ConfigValues =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A secret's value: replace it, or null to leave it out. */
type Change = (value: string, label: string) => string | null;

const changeSecrets = (db: Sqlite, change: Change): string[] => {
  const labels: string[] = [];
  const tables = new Set(
    (
      db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]
    ).map(({ name }) => name),
  );
  db.transaction(() => {
    for (const secret of secretColumns) {
      if (!tables.has(secret.table)) continue;
      const rows = db
        .prepare(`select * from "${secret.table}" where "${secret.column}" is not null`)
        .all() as Record<string, unknown>[];
      const update = db.prepare(
        `update "${secret.table}" set "${secret.column}" = ? where "${secret.key}" = ?`,
      );
      for (const row of rows) {
        const label = secret.label(row);
        labels.push(label);
        update.run(change(String(row[secret.column]), label), row[secret.key]);
      }
    }
    if (!tables.has('settings')) return;
    for (const { setting, field, label } of secretSettings) {
      const row = db.prepare('select value from settings where key = ?').get(setting) as
        { value: string } | undefined;
      const stored: unknown = row && JSON.parse(row.value);
      if (!isRecord(stored) || typeof stored[field] !== 'string') continue;
      labels.push(label);
      // Left out, the field is absent, as if it was never set.
      const next = { ...stored, [field]: change(stored[field], label) ?? undefined };
      db.prepare('update settings set value = ? where key = ?').run(JSON.stringify(next), setting);
    }
  })();
  return labels;
};

/**
 * Seals every secret in a database copy with the key, or clears it without one. Then rewrites the
 * file, so no plain text stays behind in its free pages. Returns what it found.
 */
export const sealDatabaseSecrets = (db: Sqlite, key: Buffer | undefined): string[] => {
  db.pragma('secure_delete = ON');
  const labels = changeSecrets(db, (value) => (key ? seal(key, value) : null));
  db.exec('VACUUM');
  return labels;
};

/** Opens sealed secrets with the key, or clears them without one. Returns what it cleared. */
export const openDatabaseSecrets = (db: Sqlite, key: Buffer | undefined): string[] => {
  const leftOut: string[] = [];
  changeSecrets(db, (value, label) => {
    if (!isSealed(value)) return value;
    if (key) return unseal(key, value);
    leftOut.push(label);
    return null;
  });
  return leftOut;
};

/** The config file's own secrets: `adminToken` and each of `secrets`. */
const changeConfigSecrets = (
  config: ConfigValues,
  change: (value: string, label: string) => string | undefined,
): { config: ConfigValues; labels: string[] } => {
  const labels: string[] = [];
  const result = { ...config };
  if (typeof result.adminToken === 'string') {
    labels.push('Admin token in the config file');
    const next = change(result.adminToken, 'Admin token in the config file');
    if (next === undefined) delete result.adminToken;
    else result.adminToken = next;
  }
  if (isRecord(result.secrets)) {
    const secrets: ConfigValues = {};
    for (const [name, value] of Object.entries(result.secrets)) {
      const label = `Secret ${name} in the config file`;
      labels.push(label);
      const next = typeof value === 'string' ? change(value, label) : undefined;
      if (next !== undefined) secrets[name] = next;
    }
    result.secrets = secrets;
  }
  return { config: result, labels };
};

export const sealConfigSecrets = (config: ConfigValues, key: Buffer | undefined) =>
  changeConfigSecrets(config, (value) => (key ? seal(key, value) : undefined));

export const openConfigSecrets = (
  config: ConfigValues,
  key: Buffer | undefined,
): { config: ConfigValues; leftOut: string[] } => {
  const leftOut: string[] = [];
  const result = changeConfigSecrets(config, (value, label) => {
    if (!isSealed(value)) return value;
    if (key) return unseal(key, value);
    leftOut.push(label);
    return undefined;
  });
  return { config: result.config, leftOut };
};

/** Reads a JSON config file's text, which a Windows editor may start with a byte order mark. */
export const parseConfigText = (text: string): ConfigValues => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    // JSON.parse's message quotes the file, which holds secrets.
    throw new Error('The config file is not valid JSON');
  }
  if (!isRecord(parsed)) throw new Error('The config file must hold a JSON object');
  return parsed;
};
