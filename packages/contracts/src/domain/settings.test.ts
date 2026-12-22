import { describe, expect, it } from 'vitest';
import {
  AiSettingsSchema,
  DownloadClientSettingsSchema,
  IndexerHealthSchema,
  IndexerSchema,
  LanguageSettingsSchema,
  ReputationSchema,
} from './settings.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';

describe('IndexerSchema', () => {
  const indexer = {
    id: uuid,
    name: 'Nyaa',
    kind: 'definition',
    definitionId: 'nyaasi',
    baseUrl: 'https://nyaa.si',
    hasApiKey: false,
    enabled: true,
    priority: 1,
    minSeeders: 1,
    useFlareSolverr: false,
    createdAt: now,
    updatedAt: now,
  };

  it('accepts an indexer', () => {
    expect(IndexerSchema.safeParse(indexer).success).toBe(true);
  });
  it('has no place for a secret', () => {
    expect(IndexerSchema.safeParse({ ...indexer, apiKey: 'k' }).success).toBe(false);
  });
  it('rejects other kinds and links that are not web links', () => {
    expect(IndexerSchema.safeParse({ ...indexer, kind: 'newznab' }).success).toBe(false);
    expect(IndexerSchema.safeParse({ ...indexer, baseUrl: 'file:///etc' }).success).toBe(false);
  });
});

describe('IndexerHealthSchema', () => {
  it('accepts an untested indexer and rejects an unknown status', () => {
    const health = { indexerId: uuid, status: 'unknown', consecutiveFailures: 0 };
    expect(IndexerHealthSchema.safeParse(health).success).toBe(true);
    expect(IndexerHealthSchema.safeParse({ ...health, status: 'ok' }).success).toBe(false);
  });
});

describe('DownloadClientSettingsSchema', () => {
  it('accepts settings but no password', () => {
    const client = {
      baseUrl: 'http://127.0.0.1:8080',
      hasPassword: true,
      vpnInterface: 'wg0',
      categories: { film: 'v2-film' },
    };
    expect(DownloadClientSettingsSchema.safeParse(client).success).toBe(true);
    expect(DownloadClientSettingsSchema.safeParse({ ...client, password: 'x' }).success).toBe(
      false,
    );
  });

  it('takes whether qBittorrent runs in a container, which may be left out', () => {
    const client = { baseUrl: 'http://127.0.0.1:8080', hasPassword: false, categories: {} };
    expect(DownloadClientSettingsSchema.parse({ ...client, inContainer: true }).inContainer).toBe(
      true,
    );
    expect(DownloadClientSettingsSchema.parse(client)).not.toHaveProperty('inContainer');
    expect(DownloadClientSettingsSchema.safeParse({ ...client, inContainer: 'yes' }).success).toBe(
      false,
    );
  });
});

describe('AiSettingsSchema', () => {
  const ai = {
    fallback: 'none',
    timeoutSeconds: 30,
    autoGrab: 'when_confident',
    autoPickClosest: true,
  };
  const frontier = {
    protocol: 'anthropic',
    baseUrl: 'https://ai.example/v1',
    model: 'some-model',
    hasApiKey: true,
  };

  it('accepts no AI at all', () => {
    expect(AiSettingsSchema.safeParse(ai).success).toBe(true);
  });
  it('needs an endpoint for the frontier fallback', () => {
    expect(AiSettingsSchema.safeParse({ ...ai, fallback: 'frontier' }).success).toBe(false);
    expect(AiSettingsSchema.safeParse({ ...ai, fallback: 'frontier', frontier }).success).toBe(
      true,
    );
  });
  it('rejects a zero timeout', () => {
    expect(AiSettingsSchema.safeParse({ ...ai, timeoutSeconds: 0 }).success).toBe(false);
  });
});

describe('LanguageSettingsSchema', () => {
  it('accepts the planned defaults and rejects a threshold above 1', () => {
    const settings = {
      libraryDefault: 'any',
      animeDefault: 'english_preferred',
      confidenceThreshold: 0.8,
    };
    expect(LanguageSettingsSchema.safeParse(settings).success).toBe(true);
    expect(LanguageSettingsSchema.safeParse({ ...settings, confidenceThreshold: 80 }).success).toBe(
      false,
    );
  });
});

describe('ReputationSchema', () => {
  it('accepts faded counts and rejects negative ones', () => {
    const group = {
      kind: 'release_group',
      key: 'Judas',
      claim: 'dual_audio',
      correct: 3.7,
      wrong: 1,
      updatedAt: now,
    };
    expect(ReputationSchema.safeParse(group).success).toBe(true);
    expect(ReputationSchema.safeParse({ ...group, wrong: -1 }).success).toBe(false);
  });
});
