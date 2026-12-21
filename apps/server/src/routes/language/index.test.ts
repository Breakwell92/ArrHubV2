import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IndexerIdSchema, LanguageSignalSchema, LanguageVerdictSchema } from '@arrhub/contracts';
import type {
  LanguageSettings,
  LanguageVerdict,
  MediaType,
  Problem,
  Reputation,
} from '@arrhub/contracts';
import { FakeAiClient } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import language from './index.js';
import { finishRecheck, recheckRequests, requestRecheck } from './recheck.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const start = async () => {
  let context: FeatureContext | undefined;
  const server = await createTestApp({
    features: {
      language: (feature) => {
        context = feature;
        return language(feature);
      },
    },
  });
  cleanups.push(() => server.app.close());
  if (!context) throw new Error('the language feature did not load');
  const { registry } = context;
  const { database } = server;
  const send = async (method: 'GET' | 'PATCH' | 'PUT' | 'POST', url: string, payload?: object) => {
    const response = await server.app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      body: response.body ? response.json<unknown>() : undefined,
    };
  };
  const title = (mediaType: MediaType, name: string) =>
    database.titles.create({
      mediaType,
      title: name,
      externalIds: mediaType === 'anime' ? { anilist: name } : { tmdb: name },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
      languagePreference: 'english_required',
    });
  return { ...server, registry, send, title };
};

const errorPaths = (body: unknown) => (body as Problem).errors?.map(({ path }) => path);

describe('language settings', () => {
  it('starts with Any for the library and English preferred for anime', async () => {
    const { send, database } = await start();
    expect(await send('GET', '/api/language/settings')).toEqual({
      status: 200,
      body: { libraryDefault: 'any', animeDefault: 'english_preferred', confidenceThreshold: 0.8 },
    });
    // Nothing is saved until something changes.
    expect(database.settings.getLanguage()).toBeUndefined();
  });

  it('changes only what it is sent, and keeps it', async () => {
    const { send, database } = await start();
    const changed = await send('PATCH', '/api/language/settings', { animeDefault: 'any' });
    const expected: LanguageSettings = {
      libraryDefault: 'any',
      animeDefault: 'any',
      confidenceThreshold: 0.8,
    };
    expect(changed).toEqual({ status: 200, body: expected });
    await send('PATCH', '/api/language/settings', { confidenceThreshold: 0.9 });
    expect((await send('GET', '/api/language/settings')).body).toEqual({
      ...expected,
      confidenceThreshold: 0.9,
    });
    expect(database.settings.getLanguage()).toEqual({ ...expected, confidenceThreshold: 0.9 });
  });

  it('refuses a preference or threshold that does not exist', async () => {
    const { send, database } = await start();
    const wrong = await send('PATCH', '/api/language/settings', {
      libraryDefault: 'english_only',
      confidenceThreshold: 80,
    });
    expect(wrong.status).toBe(400);
    expect(errorPaths(wrong.body)?.sort()).toEqual([
      'body.confidenceThreshold',
      'body.libraryDefault',
    ]);
    expect(database.settings.getLanguage()).toBeUndefined();
  });
});

describe("a title's language preference", () => {
  it('is set, then cleared to follow the default', async () => {
    const { send, title, database } = await start();
    const heat = title('film', 'Heat');
    const url = `/api/language/titles/${heat.id}`;
    expect(await send('PUT', url, { preference: 'original_preferred' })).toEqual({
      status: 204,
      body: undefined,
    });
    expect(database.titles.get(heat.id)?.languagePreference).toBe('original_preferred');
    expect(await send('PUT', url, { preference: null })).toMatchObject({ status: 204 });
    expect(database.titles.get(heat.id)).not.toHaveProperty('languagePreference');
  });

  it('never touches the files or asks for a re-check by itself', async () => {
    const { send, title, database } = await start();
    const heat = title('film', 'Heat');
    database.files.create({
      titleId: heat.id,
      episodeIds: [],
      path: join(tmpdir(), 'Heat.mkv'),
      sizeBytes: 1,
    });
    await send('PUT', `/api/language/titles/${heat.id}`, { preference: 'any' });
    expect(database.files.listByTitle(heat.id)).toHaveLength(1);
    expect(recheckRequests(database)).toEqual([]);
  });

  it('refuses a title that does not exist, or a preference that does not', async () => {
    const { send, title } = await start();
    const missing = await send('PUT', `/api/language/titles/${randomUUID()}`, {
      preference: 'any',
    });
    expect(missing.status).toBe(404);
    const wrong = await send('PUT', `/api/language/titles/${title('film', 'Heat').id}`, {
      preference: 'english_only',
    });
    expect(wrong.status).toBe(400);
    expect(errorPaths(wrong.body)).toEqual(['body.preference']);
  });
});

describe('re-checking a title', () => {
  it("records a request for a title's files, once per title", async () => {
    const { send, title, database } = await start();
    const frieren = title('anime', 'Frieren');
    const heat = title('film', 'Heat');
    for (const { id, title: name } of [frieren, heat]) {
      database.files.create({
        titleId: id,
        episodeIds: [],
        path: join(tmpdir(), `${name}.mkv`),
        sizeBytes: 1,
      });
    }
    const recheck = (id: string) => send('POST', `/api/language/titles/${id}/recheck`);
    expect(await recheck(frieren.id)).toEqual({ status: 202, body: undefined });
    await recheck(heat.id);
    await recheck(frieren.id);
    expect(recheckRequests(database).map(({ titleId }) => titleId)).toEqual([heat.id, frieren.id]);
    expect(recheckRequests(database)[0]?.requestedAt).toMatch(/^\d{4}-\d\d-\d\dT/);

    finishRecheck(database, heat.id);
    expect(recheckRequests(database).map(({ titleId }) => titleId)).toEqual([frieren.id]);
  });

  it('has nothing to do for a title without files, and refuses one that does not exist', async () => {
    const { send, title, database } = await start();
    const heat = title('film', 'Heat');
    expect((await send('POST', `/api/language/titles/${heat.id}/recheck`)).status).toBe(202);
    expect(recheckRequests(database)).toEqual([]);
    const missing = await send('POST', `/api/language/titles/${randomUUID()}/recheck`);
    expect(missing.status).toBe(404);
  });

  it('keeps the time it was asked', async () => {
    const { title, database } = await start();
    const heat = title('film', 'Heat');
    requestRecheck(database, heat.id, new Date('2026-12-21T10:00:00Z'));
    expect(recheckRequests(database)).toEqual([
      { titleId: heat.id, requestedAt: '2026-12-21T10:00:00.000Z' },
    ]);
  });
});

describe('re-judging a release', () => {
  const at = '2026-12-21T10:00:00.000Z';
  const releaseName = 'Frieren.S01.1080p.WEB.Dual-Audio-GRP';
  const unsure: LanguageVerdict = LanguageVerdictSchema.parse({
    audioLanguages: ['ja'],
    subtitleLanguages: [],
    confidence: 0.4,
    decidingStage: 'release_name',
    reasons: ['Japanese named'],
    signals: [
      LanguageSignalSchema.parse({
        stage: 'release_name',
        audioLanguages: ['ja'],
        subtitleLanguages: [],
        confidence: 0.4,
        reasons: ['Japanese named'],
        checkedAt: at,
      }),
    ],
    checkedAt: at,
  });
  const answer = { audio: ['ja', 'en'], subtitles: ['en'], confidence: 0.85, reason: 'Dual audio' };

  const setUp = async (verdict?: LanguageVerdict) => {
    const server = await start();
    const frieren = server.title('anime', 'Zorblax Tmdb Title');
    const release = server.database.releases.record({
      parsed: {
        rawTitle: releaseName,
        alternativeTitles: [],
        seasons: [1],
        episodes: [],
        absoluteEpisodes: [],
        complete: true,
        audioLanguages: [],
        subtitleLanguages: [],
        languageTokens: ['Dual-Audio'],
        proper: false,
        repack: false,
      },
      titleId: frieren.id,
      releaseName,
      indexerId: IndexerIdSchema.parse(randomUUID()),
      downloadUrl: 'https://indexer.example/download/1.torrent',
      sizeBytes: 10,
      categories: [5070],
      attributes: {},
    });
    if (verdict) server.database.releases.saveVerdict(release.id, verdict);
    const rejudge = () => server.send('POST', `/api/language/releases/${release.id}/rejudge`);
    return { ...server, release, rejudge };
  };

  it('asks only the AI judge about a pending verdict once the AI is back', async () => {
    const { registry, database, release, rejudge } = await setUp({ ...unsure, aiPending: true });
    const ai = new FakeAiClient(() => answer);
    registry.ai = ai;
    const judged = await rejudge();
    expect(judged.status).toBe(200);
    expect(judged.body).toMatchObject({ decidingStage: 'ai_judge', audioLanguages: ['ja', 'en'] });
    expect(judged.body).not.toHaveProperty('aiPending');
    expect(database.releases.getVerdict(release.id)).toEqual(judged.body);
    expect(ai.calls).toHaveLength(1);
    // The title can come from TMDB, so the model never sees it.
    expect(JSON.stringify(ai.calls[0]?.args)).not.toContain('Zorblax');

    // Final now: asking again changes nothing.
    expect((await rejudge()).body).toEqual(judged.body);
    expect(ai.calls).toHaveLength(1);
  });

  it('keeps the verdict pending while the AI is still out of reach', async () => {
    const { registry, database, release, rejudge } = await setUp({ ...unsure, aiPending: true });
    const ai = new FakeAiClient();
    registry.ai = ai;
    const judged = await rejudge();
    expect(judged).toEqual({ status: 200, body: { ...unsure, aiPending: true } });
    expect(ai.calls).toHaveLength(1);
    expect(database.releases.getVerdict(release.id)?.aiPending).toBe(true);
  });

  it('makes a pending verdict final once no AI is set up', async () => {
    const { database, release, rejudge } = await setUp({ ...unsure, aiPending: true });
    const judged = await rejudge();
    expect(judged.status).toBe(200);
    expect(judged.body).toMatchObject({ decidingStage: 'release_name', confidence: 0.4 });
    expect(judged.body).not.toHaveProperty('aiPending');
    expect(database.releases.getVerdict(release.id)?.aiPending).toBeUndefined();
  });

  it('returns a final verdict as it is, without asking the AI', async () => {
    const { registry, rejudge } = await setUp(unsure);
    const ai = new FakeAiClient(() => answer);
    registry.ai = ai;
    expect(await rejudge()).toEqual({ status: 200, body: unsure });
    expect(ai.calls).toHaveLength(0);
  });

  it('refuses a release that is unknown or not judged yet', async () => {
    const { send, rejudge } = await setUp();
    expect((await rejudge()).status).toBe(404);
    expect((await send('POST', `/api/language/releases/${randomUUID()}/rejudge`)).status).toBe(404);
  });
});

describe('language reputation', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  type Page = { items: Reputation[]; total: number };

  it('lists each group and indexer with old outcomes faded, filtered, sorted and paged', async () => {
    const { send, database } = await start();
    expect(await send('GET', '/api/language/reputation')).toEqual({
      status: 200,
      body: { items: [], total: 0 },
    });
    const entry = (kind: Reputation['kind'], key: string, correct: number, days: number) =>
      database.reputation.save({
        kind,
        key,
        claim: 'dual_audio',
        correct,
        wrong: 1,
        updatedAt: daysAgo(days),
      });
    entry('release_group', 'Judas', 40, 90);
    entry('release_group', 'FakeSubs', 2, 1);
    entry('indexer', 'nyaa', 120, 10);

    const all = await send('GET', '/api/language/reputation');
    const page = all.body as Page;
    expect(page.total).toBe(3);
    // Newest first by default.
    expect(page.items.map(({ key }) => key)).toEqual(['FakeSubs', 'nyaa', 'Judas']);
    const judas = page.items.find(({ key }) => key === 'Judas');
    expect(judas?.correct).toBeCloseTo(20, 3);
    expect(judas?.wrong).toBeCloseTo(0.5, 3);

    const groups = await send('GET', '/api/language/reputation?kind=release_group&sort=key');
    expect((groups.body as Page).items.map(({ key }) => key)).toEqual(['FakeSubs', 'Judas']);
    const second = await send('GET', '/api/language/reputation?sort=-correct&pageSize=1&page=2');
    expect(second.body).toMatchObject({ total: 3, items: [{ key: 'Judas' }] });
    expect((await send('GET', '/api/language/reputation?sort=claim')).status).toBe(400);
  });
});
