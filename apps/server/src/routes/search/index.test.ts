import type { Search } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { brokenId, startSearchServer } from './testing.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const start = async () => {
  const server = await startSearchServer();
  cleanups.push(() => server.app.close());
  return server;
};

describe('interactive search', () => {
  it('finds, matches and filters through the film module', async () => {
    const { send, finished, events, database, film } = await start();
    const started = await send('POST', '/api/searches', { titleId: film.id });
    expect(started.status).toBe(202);
    expect(started.body).toMatchObject({ status: 'running', titleId: film.id });

    const search = await finished((started.body as Search).id);
    const names = new Map(search.releases.map((r) => [r.id, r.releaseName]));
    expect(search.entries.map((e) => names.get(e.releaseId))).toEqual([
      'Heat.1995.1080p.BluRay.x264-GRP',
      'Heat.1995.1080p.WEB-DL.DDP5.1.H.264-GRP',
    ]);
    expect(search.rejected.map((r) => [names.get(r.releaseId), r.code])).toEqual([
      ['Cold.Heat.2011.1080p.BluRay.x264-GRP', 'wrong_title'],
      ['Heat.1995.720p.WEB-DL.DDP5.1.H.264-GRP', 'quality'],
    ]);
    expect(search.indexers.find((i) => i.indexerId === brokenId)).toMatchObject({
      status: 'failed',
      error: 'no answer within 60s',
    });
    expect(search.pick).toMatchObject({
      pickedBy: 'rules',
      releaseId: search.entries[0]?.releaseId,
    });
    expect(JSON.stringify(search)).not.toContain('magnet:');
    expect(events).toContainEqual({ type: 'search_progress', searchId: search.id });
    // Every release is stored, and the shortlist with them.
    expect(database.releases.get(search.entries[0]?.releaseId ?? ('' as never))).toBeDefined();
  });

  it('answers 404 for an unknown title, episode or search', async () => {
    const { send, film } = await start();
    const missing = '00000000-0000-4000-8000-0000000000ff';
    expect((await send('POST', '/api/searches', { titleId: missing })).status).toBe(404);
    expect((await send('GET', `/api/searches/${missing}`)).status).toBe(404);
    const episode = await send('POST', '/api/searches', {
      titleId: film.id,
      episodeId: missing,
    });
    expect(episode.status).toBe(404);
  });
});

describe('automatic search', () => {
  it('grabs the top rule score in the background', async () => {
    const { send, database, adds, film } = await start();
    const started = await send('POST', '/api/searches/automatic', { titleId: film.id });
    expect(started.status).toBe(202);
    await vi.waitFor(() => {
      expect(database.grabs.list({ titleId: film.id })).toHaveLength(1);
    });
    expect(database.picks.listRecent('rules', 10)).toHaveLength(1);
    expect(adds()).toHaveLength(1);
  });

  it('asks instead when no AI is set up and auto-pick closest match is off', async () => {
    const { send, database, adds, film } = await start();
    database.ai.save({
      fallback: 'none',
      timeoutSeconds: 30,
      autoGrab: 'when_confident',
      autoPickClosest: false,
    });
    await send('POST', '/api/searches/automatic', { titleId: film.id });
    await vi.waitFor(() => {
      expect(database.attention.listOpen(film.id)).toEqual([
        expect.objectContaining({ kind: 'ai_unreachable' }),
      ]);
    });
    expect(adds()).toEqual([]);
  });

  it('answers 404 for an unknown title', async () => {
    const { send } = await start();
    const missing = '00000000-0000-4000-8000-0000000000ff';
    expect((await send('POST', '/api/searches/automatic', { titleId: missing })).status).toBe(404);
  });
});
