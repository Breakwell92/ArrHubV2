import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateDatabase, openDatabase } from '@arrhub/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.js';
import { applyPendingRestore, isRestorePending } from './restore.js';

// These write whole databases to disk, which has taken over 20 seconds on a busy Windows runner.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'arrhub-backup-cli-'));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

/** A data folder with a database holding one secret, and the environment that points at it. */
const setUp = () => {
  const dataDir = tempDir();
  const database = openDatabase(join(dataDir, 'arrhub.db'));
  migrateDatabase(database);
  database.downloadClient.save({
    baseUrl: 'http://127.0.0.1:8080',
    categories: {},
    password: 'qbit-password-very-secret',
  });
  database.close();
  writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ port: 4487 }));
  return { dataDir, env: { ARRHUB_DATA_DIR: dataDir } as NodeJS.ProcessEnv };
};

const run = async (args: string[], env: NodeJS.ProcessEnv, stdin = '') => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(
    args,
    env,
    {
      out: (line) => out.push(line),
      err: (line) => err.push(line),
      readStdin: () => Promise.resolve(stdin),
    },
    '1.0.0',
  );
  return { code, out: out.join('\n'), err: err.join('\n') };
};

const password = (dataDir: string) => {
  const database = openDatabase(join(dataDir, 'arrhub.db'));
  try {
    return database.downloadClient.getPassword();
  } finally {
    database.close();
  }
};

describe('arrhub-backup', () => {
  it('backs up, lists and restores, with the passphrase from the environment and stdin', async () => {
    const { dataDir, env } = setUp();
    const backedUp = await run(['backup'], { ...env, ARRHUB_BACKUP_PASSPHRASE: 'correct horse' });
    expect(backedUp).toMatchObject({ code: 0, err: '' });
    expect(backedUp.out).toContain(join(dataDir, 'backups', 'arrhub-backup-'));
    expect(backedUp.out).not.toContain('left out');

    const [name = ''] = readdirSync(join(dataDir, 'backups'));
    const listed = await run(['list'], env);
    expect(listed.code).toBe(0);
    expect(listed.out).toContain(`${name}  `);
    expect(listed.out).toContain('secrets encrypted');

    const restored = await run(['restore', name, '--passphrase-stdin'], env, 'correct horse\n');
    expect(restored).toMatchObject({ code: 0, err: '' });
    expect(restored.out).not.toContain('Left out');
    expect(isRestorePending(dataDir)).toBe(true);
    expect(applyPendingRestore(dataDir)).toBe(true);
    expect(password(dataDir)).toBe('qbit-password-very-secret');
  });

  it('restores from a folder path without the passphrase, and says what it left out', async () => {
    const { dataDir, env } = setUp();
    const folder = join(tempDir(), 'elsewhere');
    await run(['backup', '--to', folder], { ...env, ARRHUB_BACKUP_PASSPHRASE: 'correct horse' });
    const [name = ''] = readdirSync(folder);
    const restored = await run(['restore', join(folder, name)], env);
    expect(restored.code).toBe(0);
    expect(restored.out).toContain('Left out: Download client password');
    applyPendingRestore(dataDir);
    expect(password(dataDir)).toBeUndefined();
  });

  it('refuses a wrong passphrase', async () => {
    const { dataDir, env } = setUp();
    await run(['backup'], { ...env, ARRHUB_BACKUP_PASSPHRASE: 'correct horse' });
    const [name = ''] = readdirSync(join(dataDir, 'backups'));
    const restored = await run(['restore', name], { ...env, ARRHUB_BACKUP_PASSPHRASE: 'wrong' });
    expect(restored).toMatchObject({
      code: 1,
      err: "The passphrase doesn't match the one this backup was made with",
    });
    expect(isRestorePending(dataDir)).toBe(false);
  });

  it('keeps the number it is told to, and says so', async () => {
    const { dataDir, env } = setUp();
    await run(['backup'], env);
    // Names go by the millisecond.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await run(['backup', '--keep', '1'], env);
    expect(second.out).toContain('Passwords and keys were left out');
    expect(second.out).toContain('Deleted 1 older backups.');
    expect(readdirSync(join(dataDir, 'backups'))).toHaveLength(1);
  });

  it('explains itself, and fails without a database or a backup', async () => {
    const { env } = setUp();
    expect((await run(['--help'], env)).out).toContain('arrhub-backup');
    expect((await run([], env)).code).toBe(2);
    expect((await run(['explode'], env)).err).toContain('There is no command explode');
    expect((await run(['restore', 'nothing-here'], env)).code).toBe(1);

    const empty = { ARRHUB_DATA_DIR: tempDir() };
    const missing = await run(['backup'], empty);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('There is no database');
    expect(existsSync(join(empty.ARRHUB_DATA_DIR, 'arrhub.db'))).toBe(false);
  });
});
