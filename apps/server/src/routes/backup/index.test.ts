import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackupInfoSchema, BackupOverviewSchema, RestoreResultSchema } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createBackupFeature } from './index.js';

// These write whole databases to disk, which has taken over 20 seconds on a busy Windows runner.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'arrhub-backup-route-'));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

const start = async (version = '1.0.0') => {
  const dataDir = tempDir();
  const configPath = join(dataDir, 'config.json');
  writeFileSync(configPath, JSON.stringify({ adminToken: 'admin-token-very-secret' }));
  const server = await createTestApp({
    config: { dataDir },
    features: { backup: createBackupFeature({ version, configPath }) },
  });
  cleanups.push(() => server.app.close());
  server.database.downloadClient.save({
    baseUrl: 'http://127.0.0.1:8080',
    categories: {},
    password: 'qbit-password-very-secret',
  });
  const request = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) => {
    const response = await server.app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<Record<string, unknown>>() };
  };
  return { ...server, dataDir, configPath, request };
};

describe('backup routes', () => {
  it('starts with a daily schedule into the data folder, and no backups', async () => {
    const { request, dataDir } = await start();
    const { status, body } = await request('GET', '/api/backups');
    expect(status).toBe(200);
    expect(BackupOverviewSchema.parse(body)).toEqual({
      settings: { enabled: true, folder: join(dataDir, 'backups'), intervalHours: 24, keep: 7 },
      hasSessionPassphrase: false,
      restorePending: false,
      backups: [],
    });
  });

  it('saves the settings and holds the passphrase for the session without sending it back', async () => {
    const { request } = await start();
    const folder = join(tempDir(), 'nas', 'arrhub');
    const { status, body } = await request('PATCH', '/api/backups/settings', {
      folder,
      keep: 3,
      passphrase: 'correct horse',
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({ settings: { folder, keep: 3 }, hasSessionPassphrase: true });
    expect(JSON.stringify(body)).not.toContain('correct horse');
    expect(existsSync(folder)).toBe(true);

    // Backs up with the session's passphrase.
    const made = await request('POST', '/api/backups', {});
    expect(made.status).toBe(201);
    expect(BackupInfoSchema.parse(made.body).secrets).toBe('encrypted');

    const forgot = await request('PATCH', '/api/backups/settings', { passphrase: null });
    expect(forgot.body).toMatchObject({ hasSessionPassphrase: false });
    const plain = await request('POST', '/api/backups', {});
    expect(plain.body).toMatchObject({ secrets: 'left_out' });

    const list = await request('GET', '/api/backups');
    expect((list.body.backups as unknown[]).length).toBe(2);
    expect(list.body.lastRun).toMatchObject({ ok: true });
  });

  it('refuses a folder that is not a full path', async () => {
    const { request } = await start();
    const { status, body } = await request('PATCH', '/api/backups/settings', {
      folder: 'relative/backups',
    });
    expect(status).toBe(400);
    expect(body.errors).toEqual([
      { path: 'body.folder', message: 'use a full path, such as /srv/backups/arrhub' },
    ]);
  });

  it('restores with the passphrase, which finishes at the next start', async () => {
    const { request, dataDir, configPath } = await start();
    const made = await request('POST', '/api/backups', { passphrase: 'correct horse' });
    const name = String(made.body.name);

    const wrong = await request('POST', `/api/backups/${name}/restore`, { passphrase: 'nope' });
    expect(wrong).toMatchObject({ status: 422, body: { title: 'The passphrase is wrong' } });

    const restored = await request('POST', `/api/backups/${name}/restore`, {
      passphrase: 'correct horse',
    });
    expect(restored.status).toBe(200);
    expect(RestoreResultSchema.parse(restored.body)).toEqual({
      restartNeeded: true,
      secretsRestored: true,
      leftOut: [],
      message: 'Restart ArrHub to finish the restore',
    });
    expect(existsSync(join(dataDir, 'restore-pending', 'arrhub.db'))).toBe(true);
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
      adminToken: 'admin-token-very-secret',
    });
    expect((await request('GET', '/api/backups')).body).toMatchObject({ restorePending: true });
  });

  it('restores without the passphrase, and says what it left out', async () => {
    const { request } = await start();
    const made = await request('POST', '/api/backups', { passphrase: 'correct horse' });
    const restored = await request('POST', `/api/backups/${String(made.body.name)}/restore`, {});
    expect(restored.body).toMatchObject({
      secretsRestored: false,
      leftOut: ['Download client password', 'Admin token in the config file'],
    });
  });

  it('refuses a backup from a newer server, and one that is not there', async () => {
    const newer = await start('2.0.0');
    const made = await newer.request('POST', '/api/backups', {});
    const older = await start('1.0.0');
    await older.request('PATCH', '/api/backups/settings', {
      folder: join(newer.dataDir, 'backups'),
    });
    const listed = await older.request('GET', '/api/backups');
    expect(listed.body.backups).toMatchObject([
      { problem: 'It was made by ArrHub 2.0.0, which is newer than this server (1.0.0)' },
    ]);
    const refused = await older.request(
      'POST',
      `/api/backups/${String(made.body.name)}/restore`,
      {},
    );
    expect(refused).toMatchObject({
      status: 409,
      body: { detail: 'It was made by ArrHub 2.0.0, which is newer than this server (1.0.0)' },
    });

    const missing = await older.request(
      'POST',
      '/api/backups/arrhub-backup-20200101-000000-000/restore',
      {},
    );
    expect(missing.status).toBe(404);
    const traversal = await older.request('POST', '/api/backups/..%2F..%2Fetc/restore', {});
    expect(traversal.status).toBe(400);
  });
});
