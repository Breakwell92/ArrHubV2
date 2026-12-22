import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { openMemoryDatabase } from '../database.js';
import type { Database } from '../database.js';
import type { AiSettingsInput } from './settings.js';

let database: Database;
beforeEach(() => {
  database = openMemoryDatabase();
});

describe('SettingsRepository', () => {
  it('stores any JSON value and checks it on the way out', () => {
    const schema = z.strictObject({ ratio: z.number() });
    expect(database.settings.get('seeding', schema)).toBeUndefined();
    database.settings.set('seeding', { ratio: 1 });
    database.settings.set('seeding', { ratio: 2 });
    expect(database.settings.get('seeding', schema)).toEqual({ ratio: 2 });
    expect(() => database.settings.get('seeding', z.string())).toThrow();
    database.settings.set('paused', false);
    expect(database.settings.get('paused', z.boolean())).toBe(false);
  });

  it('stores the language settings', () => {
    const language = {
      libraryDefault: 'any',
      animeDefault: 'english_preferred',
      confidenceThreshold: 0.8,
    } as const;
    expect(database.settings.getLanguage()).toBeUndefined();
    database.settings.setLanguage(language);
    expect(database.settings.getLanguage()).toEqual(language);
    expect(() => {
      database.settings.setLanguage({ ...language, confidenceThreshold: 2 });
    }).toThrow();
  });
});

describe('DownloadClientRepository', () => {
  const input = {
    baseUrl: 'http://qbittorrent:8080',
    username: 'admin',
    vpnInterface: 'wg0',
    categories: {},
  };

  it('gives the password only when asked for it by name', () => {
    expect(database.downloadClient.get()).toBeUndefined();
    expect(database.downloadClient.getPassword()).toBeUndefined();
    const saved = database.downloadClient.save({ ...input, password: 'secret' });
    expect(saved).toEqual({ ...input, hasPassword: true });
    expect(database.downloadClient.get()).toEqual(saved);
    expect(database.downloadClient.getPassword()).toBe('secret');
  });

  it('keeps whether qBittorrent runs in a container', () => {
    expect(database.downloadClient.save({ ...input, inContainer: true }).inContainer).toBe(true);
    expect(database.downloadClient.get()?.inContainer).toBe(true);
    database.downloadClient.save({ ...input, inContainer: false });
    expect(database.downloadClient.get()?.inContainer).toBe(false);
    database.downloadClient.save(input);
    expect(database.downloadClient.get()).not.toHaveProperty('inContainer');
  });

  it('keeps the password unless given another, and clears it on null', () => {
    database.downloadClient.save({ ...input, password: 'secret' });
    const changed = database.downloadClient.save({
      baseUrl: 'http://other:8080',
      categories: { film: 'v2-film' },
    });
    expect(changed).toEqual({
      baseUrl: 'http://other:8080',
      categories: { film: 'v2-film' },
      hasPassword: true,
    });
    expect(database.downloadClient.get()).toEqual(changed);
    expect(database.downloadClient.getPassword()).toBe('secret');
    expect(database.downloadClient.save({ ...input, password: null }).hasPassword).toBe(false);
    expect(database.downloadClient.getPassword()).toBeUndefined();
  });
});

describe('AiSettingsRepository', () => {
  const general = {
    fallback: 'none',
    timeoutSeconds: 30,
    autoGrab: 'when_confident',
    autoPickClosest: true,
  } as const;
  const local = {
    protocol: 'openai',
    baseUrl: 'http://localhost:8000/v1',
    model: 'local-model',
  } as const;
  const frontier = {
    protocol: 'anthropic',
    baseUrl: 'https://ai.example/v1',
    model: 'big-model',
  } as const;
  const input: AiSettingsInput = {
    ...general,
    local: { ...local, apiKey: 'local-key' },
    frontier: { ...frontier, apiKey: 'frontier-key' },
  };

  it('gives the keys only when asked for them by name', () => {
    expect(database.ai.get()).toBeUndefined();
    const saved = database.ai.save(input);
    expect(saved).toEqual({
      ...general,
      local: { ...local, hasApiKey: true },
      frontier: { ...frontier, hasApiKey: true },
    });
    expect(database.ai.get()).toEqual(saved);
    expect(database.ai.getApiKey('local')).toBe('local-key');
    expect(database.ai.getApiKey('frontier')).toBe('frontier-key');
  });

  it('keeps a key unless given another, and clears it on null', () => {
    database.ai.save(input);
    database.ai.save({ ...general, local, frontier: { ...frontier, apiKey: null } });
    expect(database.ai.getApiKey('local')).toBe('local-key');
    expect(database.ai.getApiKey('frontier')).toBeUndefined();
    expect(database.ai.get()?.frontier?.hasApiKey).toBe(false);
  });

  it('removes an endpoint that is left out, along with its key', () => {
    database.ai.save(input);
    expect(database.ai.save({ ...general, local })).not.toHaveProperty('frontier');
    expect(database.ai.getApiKey('frontier')).toBeUndefined();
  });

  it('saves nothing when the settings are invalid', () => {
    const saved = database.ai.save(input);
    expect(() => database.ai.save({ ...general, local, fallback: 'frontier' })).toThrow();
    expect(database.ai.get()).toEqual(saved);
    expect(database.ai.getApiKey('frontier')).toBe('frontier-key');
  });
});
