import { IndexerIdSchema, InfoHashSchema } from '@arrhub/contracts';
import type { BlocklistEntry, SearchTarget, ServerEvent } from '@arrhub/contracts';
import { FakeDownloadClient } from '@arrhub/contracts/fakes';
import { grabTag } from '@arrhub/search';
import { afterEach, describe, expect, it } from 'vitest';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { createDownloadClientFeature } from '../download-client/index.js';
import { createQueueFeature } from '../queue/index.js';
import { createBlocklistFeature } from './index.js';

const hash = InfoHashSchema.parse('5d3f4a2b1c0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a');
const indexerId = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000a');
const releaseName = 'Heat.1995.1080p.BluRay.x264-GRP';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Nothing here reaches the network: qBittorrent is a fake. */
const start = async () => {
  const client = new FakeDownloadClient();
  const searches: SearchTarget[] = [];
  const events: ServerEvent[] = [];
  const searchAgain = (target: SearchTarget) => searches.push(target);
  const { app, database } = await createTestApp({
    features: {
      blocklist: (context) => {
        context.events.subscribe(({ event }) => events.push(event));
        return createBlocklistFeature({ searchAgain }, { noMetadataMs: 0 })(context);
      },
      'download-client': createDownloadClientFeature(() => ({
        client,
        vpn: { check: () => Promise.resolve({ ok: true, message: 'Bound', checkedHere: true }) },
      })),
      queue: createQueueFeature({ searchAgain }),
    },
  });
  cleanups.push(() => app.close());
  const send = async (method: 'GET' | 'PATCH' | 'DELETE', url: string, payload?: object) => {
    const response = await app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    const body: unknown = response.body === '' ? undefined : response.json();
    return { status: response.statusCode, body };
  };
  await send('PATCH', '/api/download-client', { baseUrl: 'http://127.0.0.1:8080' });
  const title = database.titles.create({
    mediaType: 'film',
    title: 'Heat',
    year: 1995,
    alternativeTitles: [],
    externalIds: { tmdb: '949' },
    monitored: true,
    waitForMatch: false,
  });
  const release = database.releases.record({
    parsed: {
      rawTitle: releaseName,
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
    },
    titleId: title.id,
    releaseName,
    indexerId,
    downloadUrl: `magnet:?xt=urn:btih:${hash}`,
    infoHash: hash,
    sizeBytes: 10,
    categories: [2000],
    attributes: {},
  });
  const grab = database.grabs.create({
    titleId: title.id,
    releaseId: release.id,
    magnetUri: `magnet:?xt=urn:btih:${hash}`,
    infoHash: hash,
    status: 'sent',
  });
  await client.add({
    source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` },
    mode: 'start',
    category: 'arrhub-films',
    tags: [grabTag(grab.id)],
  });
  return { app, database, client, send, searches, events, title, grab };
};

describe('the blocklist', () => {
  it('blocklists a download with no file list, then lists and removes the entry', async () => {
    const { app, database, client, send, searches, events, title, grab } = await start();
    await app.importer.poll();
    await app.failures.check();
    expect(client.calls.filter(({ method }) => method === 'remove')).toHaveLength(1);
    expect(database.grabs.get(grab.id)?.status).toBe('failed');
    expect(searches).toEqual([{ titleId: title.id }]);
    const queued = events.filter((event) => event.type === 'queue_progress').at(-1);
    expect(queued).toMatchObject({ items: [{ status: 'error' }] });

    const listed = await send('GET', `/api/blocklist?reason=no_seeds&titleId=${title.id}`);
    expect(listed).toMatchObject({
      status: 200,
      body: { total: 1, items: [{ releaseName, infoHash: hash, reason: 'no_seeds' }] },
    });
    const none = await send('GET', '/api/blocklist?reason=manual');
    expect(none.body).toEqual({ items: [], total: 0 });

    const [entry] = (listed.body as { items: BlocklistEntry[] }).items;
    expect((await send('DELETE', `/api/blocklist/${entry?.id ?? ''}`)).status).toBe(204);
    expect((await send('DELETE', `/api/blocklist/${entry?.id ?? ''}`)).status).toBe(404);
    expect((await send('GET', '/api/blocklist')).body).toEqual({ items: [], total: 0 });
  });

  it("holds what the queue's remove and blocklist adds, sorted by name", async () => {
    const { app, database, send } = await start();
    database.blocklist.add({ releaseName: 'A.Film.2001', reason: 'manual' });
    await app.importer.poll();
    const [item] = database.downloads.list();
    const removed = await send('DELETE', `/api/queue/${item?.id ?? ''}?blocklist=true`);
    expect(removed.status).toBe(204);
    const listed = await send('GET', '/api/blocklist?sort=-releaseName');
    expect(listed.body).toMatchObject({
      total: 2,
      items: [{ releaseName, reason: 'manual' }, { releaseName: 'A.Film.2001' }],
    });
  });

  it('refuses a grab with no video in it, with the reason on the blocklist', async () => {
    const { app, database, client, grab } = await start();
    client.setFiles(hash, [{ path: 'Heat.1995.mkv.exe', sizeBytes: 10 }]);
    await app.fileTypes.check();
    expect(database.grabs.get(grab.id)?.status).toBe('failed');
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({
        reason: 'wrong_release',
        note: 'It has no video files, only .exe',
      }),
    ]);
  });

  it('gives the language engine failRelease', async () => {
    const { app, database, grab } = await start();
    await app.failures.failRelease(grab.id, 'The audio is French');
    expect(database.blocklist.list()).toEqual([
      expect.objectContaining({ reason: 'bad_language', note: 'The audio is French' }),
    ]);
  });
});
