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
      familyHost: '127.0.0.1',
      host: '0.0.0.0',
      port: 4848,
      mediaRoots: [],
      webDir: resolve(import.meta.dirname, '../../../web/dist'),
      logLevel: 'info',
      secrets: {},
      defaultIndexers: true,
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
      ARRHUB_TMDB_URL: 'http://127.0.0.1:5001/3',
      ARRHUB_TMDB_IMAGE_URL: 'http://127.0.0.1:5001/t/p/',
      ARRHUB_ANILIST_URL: 'http://127.0.0.1:5002/',
      ARRHUB_OPENSUBTITLES_URL: 'http://127.0.0.1:4540/api/v1',
      ARRHUB_OPENSUBTITLES_USERNAME: 'dan',
      ARRHUB_SECRET_OPENSUBTITLES: 'opensubtitles-key',
      ARRHUB_SECRET_OPENSUBTITLES_PASSWORD: 'opensubtitles-password',
      ARRHUB_SPEECH_URL: 'http://127.0.0.1:4362',
      ARRHUB_SPEECH_MODEL: 'small',
      ARRHUB_DEFAULT_INDEXERS: 'false',
    });
    expect(config).toMatchObject({
      tmdbUrl: 'http://127.0.0.1:5001/3',
      tmdbImageUrl: 'http://127.0.0.1:5001/t/p/',
      anilistUrl: 'http://127.0.0.1:5002/',
      opensubtitlesUrl: 'http://127.0.0.1:4540/api/v1',
      opensubtitlesUsername: 'dan',
      speechUrl: 'http://127.0.0.1:4362',
      speechModel: 'small',
      defaultIndexers: false,
      host: '::1',
      mediaRoots: roots,
      webDir: join(folder, 'web'),
      logLevel: 'warn',
      adminToken: 'sixteen-letters-x',
      secrets: {
        tmdb: 'key-from-env',
        opensubtitles: 'opensubtitles-key',
        opensubtitles_password: 'opensubtitles-password',
      },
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

  it('reads service addresses and the default indexers from the file', () => {
    writeConfig({ tmdbUrl: 'https://tmdb.example/3', defaultIndexers: false });
    const config = loadConfig({ ARRHUB_DATA_DIR: folder });
    expect(config).toMatchObject({ tmdbUrl: 'https://tmdb.example/3', defaultIndexers: false });
    expect(config.anilistUrl).toBeUndefined();
    // The speech check is off unless asked for.
    expect(config.speechUrl).toBeUndefined();
  });

  it('refuses a service address that is not http, and a flag that is not true or false', () => {
    const message = errorOf({
      ARRHUB_DATA_DIR: folder,
      ARRHUB_TMDB_URL: 'ftp://tmdb.example/',
      ARRHUB_TMDB_IMAGE_URL: 'not an address',
      ARRHUB_DEFAULT_INDEXERS: 'nope',
    });
    for (const part of ['tmdbUrl', 'tmdbImageUrl', 'defaultIndexers']) {
      expect(message).toContain(part);
    }
    expect(message).not.toMatch(/ftp:|not an address|nope/);
  });

  it('reads the MusicBrainz contact, and refuses one that would break the User-Agent', () => {
    expect(loadConfig({ ARRHUB_DATA_DIR: folder }).musicbrainzContact).toBeUndefined();
    const config = loadConfig({
      ARRHUB_DATA_DIR: folder,
      ARRHUB_MUSICBRAINZ_CONTACT: ' https://example.org/contact ',
    });
    expect(config.musicbrainzContact).toBe('https://example.org/contact');
    const message = errorOf({ ARRHUB_DATA_DIR: folder, ARRHUB_MUSICBRAINZ_CONTACT: 'me (home)' });
    expect(message).toContain('musicbrainzContact: use a URL or email address');
    expect(message).not.toContain('me (home)');
  });

  it('reads the MCP home networks from the environment and the file', () => {
    expect(loadConfig({ ARRHUB_DATA_DIR: folder }).mcpHomeNetworks).toBeUndefined();
    const fromEnv = loadConfig({
      ARRHUB_DATA_DIR: folder,
      ARRHUB_MCP_HOME_NETWORKS: '192.168.50.0/24, 100.64.0.0/10',
    });
    expect(fromEnv.mcpHomeNetworks).toEqual(['192.168.50.0/24', '100.64.0.0/10']);
    writeConfig({ mcpHomeNetworks: ['10.0.0.0/8'] });
    expect(loadConfig({ ARRHUB_DATA_DIR: folder }).mcpHomeNetworks).toEqual(['10.0.0.0/8']);
    expect(loadConfig({ ARRHUB_DATA_DIR: folder, ARRHUB_MCP_HOME_NETWORKS: '' })).toMatchObject({
      mcpHomeNetworks: ['10.0.0.0/8'],
    });
  });

  it('refuses an MCP home network it cannot read', () => {
    const message = errorOf({ ARRHUB_DATA_DIR: folder, ARRHUB_MCP_HOME_NETWORKS: '192.168.1.1' });
    expect(message).toContain('mcpHomeNetworks.0: use networks such as 192.168.0.0/16');
  });

  it('does not quote a file that is not JSON', () => {
    writeConfig('{"adminToken": hunter2}');
    const message = errorOf({ ARRHUB_DATA_DIR: folder });
    expect(message).toContain('is not valid JSON');
    expect(message).not.toContain('hunter2');
  });
});
