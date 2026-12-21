import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMemoryDatabase } from '@arrhub/db';
import { createApp } from '../app/app.js';
import type { AppOptions } from '../app/app.js';
import type { Feature } from '../app/feature.js';
import { createLogger } from '../app/log.js';
import { hashToken } from '../auth/auth.js';
import type { Config } from '../config/config.js';

export const adminToken = 'test-admin-token';
export const asAdmin = { authorization: `Bearer ${adminToken}` };

export interface TestAppOptions {
  config?: Partial<Config>;
  features?: Record<string, Feature>;
}

/** The whole server around a database in memory. Every feature is loaded unless some are given. */
export const createTestApp = async ({ config, features }: TestAppOptions = {}) => {
  const database = openMemoryDatabase();
  const lines: string[] = [];
  const nowhere = join(tmpdir(), randomUUID());
  const options: AppOptions = {
    config: {
      dataDir: nowhere,
      host: '127.0.0.1',
      port: 0,
      mediaRoots: [],
      webDir: nowhere,
      logLevel: 'debug',
      adminToken,
      secrets: {},
      defaultIndexers: true,
      ...config,
    },
    database,
    log: createLogger({ write: (line) => lines.push(line) }, 'debug', [adminToken]),
    ...(features && { features: new Map(Object.entries(features)) }),
  };
  const app = await createApp(options);

  /** Pairs a device, and returns what it would send. */
  const pairDevice = (expiresAt?: string) => {
    const token = randomUUID();
    const device = database.devices.create({ name: 'Phone' });
    const stored = database.devices.createToken({
      deviceId: device.id,
      tokenHash: hashToken(token),
      expiresAt,
    });
    return { device, token, stored, headers: { authorization: `Bearer ${token}` } };
  };
  /** `lines` holds the log as it is written. */
  return { app, database, lines, pairDevice };
};
