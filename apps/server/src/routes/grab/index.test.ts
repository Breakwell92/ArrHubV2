import { PluginError, problemTypes } from '@arrhub/contracts';
import type { GrabSummary, Search } from '@arrhub/contracts';
import { fileCheckTag, grabTag } from '@arrhub/search';
import { afterEach, describe, expect, it } from 'vitest';
import { startSearchServer } from '../search/testing.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const searched = async () => {
  const server = await startSearchServer();
  cleanups.push(() => server.app.close());
  const started = await server.send('POST', '/api/searches', { titleId: server.film.id });
  return { ...server, search: await server.finished((started.body as Search).id) };
};

describe('grabbing from an interactive search', () => {
  it('sends the release with the category and grab tag, and records the choice', async () => {
    const { send, database, adds, events, search, film } = await searched();
    const chosen = search.entries[1]?.releaseId;
    const grabbed = await send('POST', '/api/grabs', { searchId: search.id, releaseId: chosen });
    const grab = grabbed.body as GrabSummary;
    expect(grabbed).toMatchObject({ status: 201, body: { releaseId: chosen, status: 'sent' } });
    expect(grabbed.body).not.toHaveProperty('magnetUri');
    expect(adds()).toEqual([
      expect.objectContaining({
        mode: 'metadata_only',
        category: 'arrhub-films',
        tags: [grabTag(grab.id), fileCheckTag],
      }),
    ]);
    expect(database.picks.listRecent('user', 10)).toEqual([
      expect.objectContaining({
        releaseId: chosen,
        titleId: film.id,
        reason: 'Chosen in an interactive search: number 2 of 2',
      }),
    ]);
    expect(events).toContainEqual({ type: 'grab', grab: grabbed.body });

    const again = await send('POST', '/api/grabs', { searchId: search.id, releaseId: chosen });
    expect(again.status).toBe(409);
  });

  it('refuses when the VPN check fails, and sends nothing', async () => {
    const { send, adds, world, database, search } = await searched();
    await send('PATCH', '/api/download-client', { vpnInterface: 'wg0' });
    world.binding = { ...world.binding, interfaceId: '' };
    const refused = await send('POST', '/api/grabs', {
      searchId: search.id,
      releaseId: search.entries[0]?.releaseId,
    });
    expect(refused).toMatchObject({ status: 409, body: { type: problemTypes.vpnCheckFailed } });
    expect(adds()).toEqual([]);
    expect(database.grabs.list()).toEqual([]);
  });

  it('records a failed grab when qBittorrent refuses it', async () => {
    const { send, client, database, search } = await searched();
    client.fail('add', new PluginError('unreachable', 'qBittorrent did not answer'));
    const failed = await send('POST', '/api/grabs', {
      searchId: search.id,
      releaseId: search.entries[0]?.releaseId,
    });
    expect(failed).toMatchObject({ status: 502, body: { title: 'qBittorrent did not answer' } });
    expect(database.grabs.list()).toEqual([
      expect.objectContaining({ status: 'failed', error: 'qBittorrent did not answer' }),
    ]);
  });

  it('answers 404 for an unknown search or release', async () => {
    const { send, search } = await searched();
    const missing = '00000000-0000-4000-8000-0000000000ff';
    const noSearch = await send('POST', '/api/grabs', { searchId: missing, releaseId: missing });
    expect(noSearch.status).toBe(404);
    const noRelease = await send('POST', '/api/grabs', { searchId: search.id, releaseId: missing });
    expect(noRelease.status).toBe(404);
  });
});
