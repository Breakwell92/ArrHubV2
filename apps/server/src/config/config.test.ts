import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'arrhub-config-'));
});
afterEach(() => {
  rmSync(folder, { recursive: true });
});

const writeConfig = (contents: unknown, file = join(folder, 'config.json')) => {
  writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  return file;
};
const errorOf = (env: NodeJS.ProcessEnv) => {
  try {
    loadConfig(env);
  } catch (error) {
    return String(error);
  }
  throw new Error('expected a ConfigError');
};

describe('loadConfig', () => {
  it('needs no configuration, and then has no admin token', () => {
    const config = loadConfig({ ARRHUB_DATA_DIR: folder });
    expect(config).toEqual({
      dataDir: folder,
      host: '0.0.0.0',
      port: 4848,
      mediaRoots: [],
      webDir: resolve(import.meta.dirname, '../../../web/dist'),
      logLevel: 'info',
      secrets: {},
    });
  });

  it('prefers the environment to the file, and the file to the defaults', () => {
    writeConfig({ port: 5000, host: '10.0.0.1' });
    const env = { ARRHUB_DATA_DIR: folder, ARRHUB_PORT: '6000' };
    const config = loadConfig(env, { host: 'ignored', logLevel: 'debug' });
    expect(config).toMatchObject({ port: 6000, host: '10.0.0.1', logLevel: 'debug' });
  });

  it('reads everything from the environment', () => {
    const roots = [join(folder, 'films'), join(folder, 'series')];
    const config = loadConfig({
      ARRHUB_DATA_DIR: folder,
      ARRHUB_HOST: '::1',
      ARRHUB_MEDIA_ROOTS: roots.join(delimiter),
      ARRHUB_WEB_DIR: join(folder, 'web'),
      ARRHUB_LOG_LEVEL: 'warn',
      ARRHUB_ADMIN_TOKEN: 'sixteen-letters-x',
      ARRHUB_SECRET_TMDB: 'key-from-env',
    });
    expect(config).toMatchObject({
      host: '::1',
      mediaRoots: roots,
      webDir: join(folder, 'web'),
      logLevel: 'warn',
      adminToken: 'sixteen-letters-x',
      secrets: { tmdb: 'key-from-env' },
    });
  });

  it('treats an empty variable as one that is not set', () => {
    const env = { ARRHUB_DATA_DIR: folder, ARRHUB_PORT: '', ARRHUB_ADMIN_TOKEN: '' };
    const config = loadConfig(env);
    expect(config.port).toBe(4848);
    expect(config.adminToken).toBeUndefined();
  });

  it('keeps the secrets of the file next to those of the environment', () => {
    writeConfig({ secrets: { tmdb: 'file-tmdb', tvdb: 'file-tvdb' } });
    const config = loadConfig({ ARRHUB_DATA_DIR: folder, ARRHUB_SECRET_TMDB: 'env-tmdb' });
    expect(config.secrets).toEqual({ tmdb: 'env-tmdb', tvdb: 'file-tvdb' });
  });

  it('reads paths in the file from where the file is', () => {
    mkdirSync(join(folder, 'etc'));
    const file = writeConfig(
      { dataDir: '../data', mediaRoots: ['films'] },
      join(folder, 'etc', 'arrhub.json'),
    );
    const config = loadConfig({ ARRHUB_CONFIG: file });
    expect(config.dataDir).toBe(join(folder, 'data'));
    expect(config.mediaRoots).toEqual([join(folder, 'etc', 'films')]);
  });

  it('accepts a file that starts with a byte order mark', () => {
    writeConfig('\uFEFF{"port":5000}');
    expect(loadConfig({ ARRHUB_DATA_DIR: folder }).port).toBe(5000);
  });

  it('refuses a file that was asked for and is not there', () => {
    expect(errorOf({ ARRHUB_CONFIG: join(folder, 'none.json') })).toContain("can't be read");
  });

  it('names every mistake, without showing a value', () => {
    writeConfig({ adminToken: 'hunter2', prot: 1, secrets: { tmdb: 'short' } });
    const message = errorOf({ ARRHUB_DATA_DIR: folder, ARRHUB_PORT: '70000' });
    for (const part of ['adminToken', 'prot', 'secrets.tmdb', 'port']) {
      expect(message).toContain(part);
    }
    expect(message).not.toMatch(/hunter2|short\b/);
  });

  it('does not quote a file that is not JSON', () => {
    writeConfig('{"adminToken": hunter2}');
    const message = errorOf({ ARRHUB_DATA_DIR: folder });
    expect(message).toContain('is not valid JSON');
    expect(message).not.toContain('hunter2');
  });
});
