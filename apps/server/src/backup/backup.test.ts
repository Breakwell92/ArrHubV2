import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateDatabase, openDatabase } from '@arrhub/db';
import type { Database } from '@arrhub/db';
import SqliteDatabase from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { backupNameAt, createBackup, listBackups, pruneBackups } from './backup.js';
import { WrongPassphraseError } from './crypto.js';
import { readManifest } from './manifest.js';
import {
  applyPendingRestore,
  databasePath,
  isRestorePending,
  prepareRestore,
  RestoreRefusedError,
} from './restore.js';
import { notSecret, secretColumns } from './secrets.js';

// These write whole databases to disk, which has taken over 20 seconds on a busy Windows runner.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'arrhub-backup-test-'));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const openLive = (dataDir: string): Database => {
  const database = openDatabase(databasePath(dataDir));
  migrateDatabase(database);
  let open = true;
  cleanups.push(() => {
    if (open) database.close();
  });
  const close = database.close.bind(database);
  return {
    ...database,
    close: () => {
      if (open) close();
      open = false;
    },
  };
};

const secrets = {
  indexer: 'indexer-key-very-secret',
  password: 'qbit-password-very-secret',
  ai: 'sk-ai-key-very-secret',
  admin: 'admin-token-very-secret',
  tmdb: 'tmdb-key-very-secret',
};

/** A library with one secret of each kind, and a config file with its own. */
const setUp = () => {
  const dataDir = tempDir();
  const database = openLive(dataDir);
  database.indexers.create({
    name: 'Knaben',
    kind: 'torznab',
    baseUrl: 'https://indexer.example/api',
    apiKey: secrets.indexer,
    enabled: true,
    priority: 10,
    minSeeders: 1,
    useFlareSolverr: false,
  });
  database.downloadClient.save({
    baseUrl: 'http://127.0.0.1:8080',
    username: 'admin',
    categories: { film: 'arrhub-films' },
    password: secrets.password,
  });
  database.ai.save({
    fallback: 'none',
    timeoutSeconds: 30,
    autoGrab: 'when_confident',
    autoPickClosest: true,
    local: {
      protocol: 'openai',
      baseUrl: 'http://127.0.0.1:11434/v1',
      model: 'qwen3',
      apiKey: secrets.ai,
    },
  });
  const configPath = join(dataDir, 'config.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      logLevel: 'debug',
      adminToken: secrets.admin,
      secrets: { tmdb: secrets.tmdb },
    }),
  );
  return { dataDir, database, configPath, folder: join(tempDir(), 'backups') };
};

const backUp = (
  { database, folder, configPath }: ReturnType<typeof setUp>,
  passphrase?: string,
  now?: Date,
) =>
  createBackup({
    database,
    folder,
    configPath,
    serverVersion: '1.0.0',
    passphrase,
    trigger: 'manual',
    now,
  });

/** Restores into a new data folder and opens the result, as the next start would. */
const restoreFresh = async (backup: string, passphrase?: string) => {
  const dataDir = tempDir();
  const configPath = join(dataDir, 'config.json');
  const result = await prepareRestore({
    backup,
    dataDir,
    configPath,
    serverVersion: '1.0.0',
    passphrase,
  });
  expect(isRestorePending(dataDir)).toBe(true);
  expect(applyPendingRestore(dataDir)).toBe(true);
  expect(isRestorePending(dataDir)).toBe(false);
  const database = openLive(dataDir);
  const config = existsSync(configPath)
    ? (JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>)
    : undefined;
  return { result, database, config, dataDir };
};

const fileHas = (path: string, text: string) => readFileSync(path).includes(text);

describe('backing up', () => {
  it('copies a database that is being written to, and restores it', async () => {
    const dataDir = tempDir();
    const database = openLive(dataDir);
    const big = 'x'.repeat(2_000);
    database.transaction(() => {
      for (let index = 0; index < 3_000; index += 1) {
        database.cache.set('test', `before-${String(index)}`, { big }, 3_600);
      }
    });

    // Writes between the steps of the copy, and stops with it, so a slow disk can't leave it running.
    let writes = 0;
    const busy: Database = {
      ...database,
      backup: async (path) => {
        const state = { copying: true };
        const copy = database.backup(path).finally(() => {
          state.copying = false;
        });
        const write = async () => {
          while (state.copying) {
            database.cache.set('test', `during-${String(writes)}`, { big }, 3_600);
            writes += 1;
            await new Promise((resolve) => setImmediate(resolve));
          }
        };
        await Promise.all([copy, write()]);
      },
    };
    const folder = join(tempDir(), 'backups');
    const info = await createBackup({
      database: busy,
      folder,
      configPath: join(dataDir, 'config.json'),
      serverVersion: '1.0.0',
      trigger: 'scheduled',
    });
    expect(writes).toBeGreaterThan(0);
    expect(info).toMatchObject({ trigger: 'scheduled', secrets: 'none', hasConfig: false });

    const copy = new SqliteDatabase(join(folder, info.name, 'arrhub.db'), { readonly: true });
    const count = (
      copy.prepare("select count(*) as n from cache where namespace = 'test'").get() as {
        n: number;
      }
    ).n;
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(copy.pragma('journal_mode', { simple: true })).toBe('delete');
    copy.close();
    expect(count).toBeGreaterThanOrEqual(3_000);
    expect(count).toBeLessThanOrEqual(3_000 + writes);

    const restored = await restoreFresh(join(folder, info.name));
    expect(restored.result).toEqual({
      restartNeeded: true,
      secretsRestored: true,
      leftOut: [],
      message: 'Restart ArrHub to finish the restore',
    });
    expect(restored.database.cache.get('test', 'before-2999')).toEqual({ big });
  });

  it('seals every secret with the passphrase, and opens them again with it', async () => {
    const setup = setUp();
    const info = await backUp(setup, 'correct horse battery');
    const folder = join(setup.folder, info.name);
    expect(info.secrets).toBe('encrypted');
    expect(info.hasConfig).toBe(true);

    for (const value of Object.values(secrets)) {
      expect(fileHas(join(folder, 'arrhub.db'), value)).toBe(false);
      expect(fileHas(join(folder, 'config.json'), value)).toBe(false);
      expect(fileHas(join(folder, 'manifest.json'), value)).toBe(false);
    }
    expect(fileHas(join(folder, 'manifest.json'), 'correct horse')).toBe(false);
    expect(readManifest(folder)).toMatchObject({
      format: 1,
      serverVersion: '1.0.0',
      secrets: 'encrypted',
      leftOut: [],
      encryption: { cipher: 'aes-256-gcm', kdf: { name: 'scrypt' } },
    });

    const { result, database, config } = await restoreFresh(folder, 'correct horse battery');
    expect(result.secretsRestored).toBe(true);
    const [indexer] = database.indexers.list();
    expect(indexer && database.indexers.getApiKey(indexer.id)).toBe(secrets.indexer);
    expect(database.downloadClient.getPassword()).toBe(secrets.password);
    expect(database.ai.getApiKey('local')).toBe(secrets.ai);
    expect(config).toEqual({
      logLevel: 'debug',
      adminToken: secrets.admin,
      secrets: { tmdb: secrets.tmdb },
    });
  });

  it('refuses a wrong passphrase before changing anything', async () => {
    const setup = setUp();
    const info = await backUp(setup, 'correct horse battery');
    const dataDir = tempDir();
    const configPath = join(dataDir, 'config.json');
    writeFileSync(configPath, '{"logLevel":"warn"}');
    await expect(
      prepareRestore({
        backup: join(setup.folder, info.name),
        dataDir,
        configPath,
        serverVersion: '1.0.0',
        passphrase: 'not the passphrase',
      }),
    ).rejects.toThrow(WrongPassphraseError);
    expect(isRestorePending(dataDir)).toBe(false);
    expect(readFileSync(configPath, 'utf8')).toBe('{"logLevel":"warn"}');
  });

  it('restores everything but the secrets without the passphrase, and says which', async () => {
    const setup = setUp();
    const info = await backUp(setup, 'correct horse battery');
    const { result, database, config } = await restoreFresh(join(setup.folder, info.name));
    expect(result.secretsRestored).toBe(false);
    expect(result.leftOut).toEqual([
      'API key of indexer Knaben',
      'Download client password',
      'API key of the local AI model',
      'Admin token in the config file',
      'Secret tmdb in the config file',
    ]);
    const [indexer] = database.indexers.list();
    expect(indexer).toMatchObject({ name: 'Knaben', hasApiKey: false });
    expect(database.downloadClient.get()).toMatchObject({ username: 'admin', hasPassword: false });
    expect(database.ai.get()?.local).toMatchObject({ model: 'qwen3', hasApiKey: false });
    expect(config).toEqual({ logLevel: 'debug', secrets: {} });
  });

  it('leaves the secrets out of a backup made without a passphrase', async () => {
    const setup = setUp();
    const info = await backUp(setup);
    const folder = join(setup.folder, info.name);
    expect(info.secrets).toBe('left_out');
    for (const value of Object.values(secrets)) {
      expect(fileHas(join(folder, 'arrhub.db'), value)).toBe(false);
      expect(fileHas(join(folder, 'config.json'), value)).toBe(false);
    }
    // A passphrase at restore can't bring back what isn't there.
    const { result } = await restoreFresh(folder, 'anything');
    expect(result.secretsRestored).toBe(false);
    expect(result.leftOut).toHaveLength(5);
  });

  it('refuses a backup from a newer server, changing nothing', async () => {
    const setup = setUp();
    const info = await backUp(setup, 'correct horse battery');
    const dataDir = tempDir();
    await expect(
      prepareRestore({
        backup: join(setup.folder, info.name),
        dataDir,
        configPath: join(dataDir, 'config.json'),
        serverVersion: '0.9.0',
      }),
    ).rejects.toThrow(RestoreRefusedError);
    expect(isRestorePending(dataDir)).toBe(false);
    expect(existsSync(join(dataDir, 'config.json'))).toBe(false);
  });

  it('keeps the database and config it replaces', async () => {
    const setup = setUp();
    const info = await backUp(setup);
    setup.database.indexers.create({
      name: 'Added after the backup',
      kind: 'torznab',
      baseUrl: 'https://other.example/api',
      enabled: true,
      priority: 20,
      minSeeders: 1,
      useFlareSolverr: false,
    });
    await prepareRestore({
      backup: join(setup.folder, info.name),
      dataDir: setup.dataDir,
      configPath: setup.configPath,
      serverVersion: '1.0.0',
    });
    // As the server stops before the next start.
    setup.database.close();
    expect(applyPendingRestore(setup.dataDir)).toBe(true);

    const restored = openLive(setup.dataDir);
    expect(restored.indexers.list().map(({ name }) => name)).toEqual(['Knaben']);
    restored.close();
    const before = new SqliteDatabase(join(setup.dataDir, 'arrhub.db.before-restore'), {
      readonly: true,
    });
    expect(before.prepare('select count(*) as n from indexers').get()).toEqual({ n: 2 });
    before.close();
    expect(JSON.parse(readFileSync(`${setup.configPath}.before-restore`, 'utf8'))).toMatchObject({
      adminToken: secrets.admin,
    });
    // Nothing waits any more.
    expect(applyPendingRestore(setup.dataDir)).toBe(false);
  });
});

describe('keeping the last N', () => {
  it('deletes the oldest backups and half-made ones, and nothing else', async () => {
    const setup = setUp();
    const times = [1, 2, 3, 4].map((day) => new Date(Date.UTC(2026, 11, day, 3)));
    for (const time of times) await backUp(setup, undefined, time);
    mkdirSync(join(setup.folder, 'my-own-copy'));
    const stale = join(setup.folder, `.${backupNameAt(new Date(Date.UTC(2026, 10, 1)))}.partial`);
    mkdirSync(stale);
    const old = new Date(Date.now() - 2 * 3_600_000);
    utimesSync(stale, old, old);

    const deleted = await pruneBackups(setup.folder, 2);
    expect(deleted).toEqual([backupNameAt(times[1] as Date), backupNameAt(times[0] as Date)]);
    expect((await readdir(setup.folder)).sort()).toEqual(
      [backupNameAt(times[2] as Date), backupNameAt(times[3] as Date), 'my-own-copy'].sort(),
    );
    const listed = await listBackups(setup.folder, '1.0.0');
    expect(listed.map(({ name }) => name)).toEqual([
      backupNameAt(times[3] as Date),
      backupNameAt(times[2] as Date),
    ]);
    expect(listed[0]?.sizeBytes).toBeGreaterThan(0);
  });

  it('marks a backup this server can not restore', async () => {
    const setup = setUp();
    await backUp(setup);
    const [listed] = await listBackups(setup.folder, '0.1.0');
    expect(listed?.problem).toBe(
      'It was made by ArrHub 1.0.0, which is newer than this server (0.1.0)',
    );
  });
});

describe('secrets in settings', () => {
  const values = {
    plex: 'plex-token-very-secret',
    feedback: 'lin_api_very_secret',
    push: 'push-key-very-secret',
  };
  const setUpSettings = () => {
    const setup = setUp();
    setup.database.settings.set('plex', { url: 'http://127.0.0.1:32400', token: values.plex });
    setup.database.settings.set('feedback', { apiKey: values.feedback, project: { id: 'p1' } });
    setup.database.settings.set('push', { publicKey: 'public', privateKey: values.push });
    return setup;
  };

  it('seals them in the copy and opens them on restore', async () => {
    const setup = setUpSettings();
    const { name } = await backUp(setup, 'a long passphrase');
    for (const value of Object.values(values)) {
      expect(fileHas(join(setup.folder, name, 'arrhub.db'), value)).toBe(false);
    }
    const { database } = await restoreFresh(join(setup.folder, name), 'a long passphrase');
    expect(database.settings.get('plex', z.unknown())).toMatchObject({ token: values.plex });
    expect(database.settings.get('feedback', z.unknown())).toMatchObject({
      apiKey: values.feedback,
    });
    expect(database.settings.get('push', z.unknown())).toMatchObject({ privateKey: values.push });
  });

  it('leaves them out without a passphrase, and keeps the rest', async () => {
    const setup = setUpSettings();
    const { name } = await backUp(setup);
    for (const value of Object.values(values)) {
      expect(fileHas(join(setup.folder, name, 'arrhub.db'), value)).toBe(false);
    }
    const { database } = await restoreFresh(join(setup.folder, name));
    expect(database.settings.get('plex', z.unknown())).toEqual({ url: 'http://127.0.0.1:32400' });
    expect(database.settings.get('feedback', z.unknown())).toEqual({ project: { id: 'p1' } });
    expect(database.settings.get('push', z.unknown())).toEqual({ publicKey: 'public' });
  });
});

describe('secretColumns', () => {
  it('covers every column whose name looks secret', () => {
    const dataDir = tempDir();
    openLive(dataDir).close();
    const db = new SqliteDatabase(databasePath(dataDir), { readonly: true });
    const tables = db
      .prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'")
      .all() as { name: string }[];
    const looksSecret = tables.flatMap(({ name }) =>
      (db.pragma(`table_info("${name}")`) as { name: string }[])
        .filter((column) => /key|password|secret|token|passphrase|cookie/i.test(column.name))
        .map((column) => `${name}.${column.name}`),
    );
    db.close();
    const known = [...secretColumns.map(({ table, column }) => `${table}.${column}`), ...notSecret];
    expect(looksSecret.filter((column) => !known.includes(column))).toEqual([]);
  });
});
