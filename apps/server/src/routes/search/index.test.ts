import { createHash } from 'node:crypto';
import { PluginError } from '@arrhub/contracts';
import type { IndexerResult, Search } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { brokenId, indexerId, result, startSearchServer } from './testing.js';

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

describe('a magnet link for a release', () => {
  const hash = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a';
  const pageUrl = 'https://indexer.example/torrent/1?apikey=topsecret';

  const withRelease = async (change: Partial<IndexerResult>) => {
    const server = await start();
    const parsed = {
      rawTitle: 'Heat',
      alternativeTitles: [],
      seasons: [],
      episodes: [],
      absoluteEpisodes: [],
      complete: false,
      audioLanguages: [],
      subtitleLanguages: [],
      languageTokens: [],
      proper: false,
      repack: false,
    };
    const release = server.database.releases.record({ ...result('Heat', 1), ...change, parsed });
    const fetched = vi.spyOn(server.indexer, 'fetchTorrent');
    const ask = async () => {
      const { status, body } = await server.send('GET', `/api/releases/${release.id}/magnet`);
      return { status, body: body as { magnetUri: string; title: string } };
    };
    return { ...server, release, fetched, ask };
  };

  it('comes from the link or hash in the results, without asking the indexer', async () => {
    const byLink = await withRelease({
      downloadUrl: `magnet:?xt=urn:btih:${hash}&tr=https%3A%2F%2Ft.example%2Fannounce%3Fpasskey%3Dtopsecret`,
    });
    const byHash = await withRelease({ downloadUrl: pageUrl, infoHash: hash });
    for (const { ask, fetched } of [byLink, byHash]) {
      const { status, body } = await ask();
      expect(status).toBe(200);
      expect(body.magnetUri).toMatch(`magnet:?xt=urn:btih:${hash}&dn=Heat&tr=`);
      expect(body.magnetUri).not.toContain('topsecret');
      expect(fetched).not.toHaveBeenCalled();
    }
  });

  it('asks the indexer when the results had neither', async () => {
    const { ask, fetched } = await withRelease({ downloadUrl: pageUrl });
    fetched.mockResolvedValueOnce({ kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` });
    expect((await ask()).body.magnetUri).toContain(`xt=urn:btih:${hash}&`);

    const content = Buffer.from('d4:infod6:lengthi1e4:name1:a12:piece lengthi1e6:pieces0:ee');
    fetched.mockResolvedValueOnce({ kind: 'file', content });
    const info = content.subarray(7, -1);
    const expected = createHash('sha1').update(info).digest('hex');
    expect((await ask()).body.magnetUri).toContain(`xt=urn:btih:${expected}&`);
  });

  it('says why there is none', async () => {
    const { ask, fetched, registry, send, release, app, pairDevice } = await withRelease({
      downloadUrl: pageUrl,
    });
    fetched.mockRejectedValueOnce(new PluginError('unreachable', 'The site did not answer'));
    expect(await ask()).toMatchObject({ status: 502, body: { title: 'The site did not answer' } });
    registry.indexers.remove(indexerId);
    expect((await ask()).status).toBe(409);
    const missing = '00000000-0000-4000-8000-0000000000ff';
    expect((await send('GET', `/api/releases/${missing}/magnet`)).status).toBe(404);
    const { headers } = pairDevice(undefined, { role: 'member', canDownload: true });
    const url = `/api/releases/${release.id}/magnet`;
    expect((await app.inject({ url, headers })).statusCode).toBe(403);
  });
});
