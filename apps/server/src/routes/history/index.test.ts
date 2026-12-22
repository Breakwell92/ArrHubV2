import type { HistoryEntry } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp, asAdmin } from '../../testing/app.js';
import { startQueueServer } from '../queue/testing.js';
import history from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const start = () => startQueueServer(cleanups);

describe('the history', () => {
  it('lists what happened, newest first, filtered by type and title', async () => {
    const { app, send, finish, title } = await start();
    finish();
    await app.importer.poll();
    const all = await send('GET', '/api/history');
    expect(all).toMatchObject({
      status: 200,
      body: { total: 1, items: [{ type: 'imported', titleName: 'Heat', titleId: title.id }] },
    });
    const none = await send('GET', '/api/history?type=import_failed');
    expect(none.body).toEqual({ items: [], total: 0 });
    const byTitle = await send('GET', `/api/history?titleId=${title.id}&sort=createdAt&pageSize=1`);
    expect((byTitle.body as { items: HistoryEntry[] }).items).toHaveLength(1);
  });

  it("names a game from IGDB, which the library doesn't store", async () => {
    const igdb = new FakeMetadataProvider({
      id: 'igdb',
      entries: [
        {
          title: {
            mediaType: 'game',
            title: 'Starfall Odyssey',
            externalIds: { igdb: '1942' },
            alternativeTitles: [],
          },
        },
      ],
    });
    const { app, database } = await createTestApp({
      features: {
        history,
        'metadata-igdb': (context) => {
          context.registry.metadata.register(igdb);
        },
      },
    });
    cleanups.push(() => app.close());
    const game = database.titles.create({
      mediaType: 'game',
      title: 'IGDB game 1942',
      alternativeTitles: [],
      externalIds: { igdb: '1942' },
      monitored: true,
      waitForMatch: false,
    });
    database.history.add({ type: 'grabbed', titleId: game.id, message: 'Grabbed' });
    const response = await app.inject({ method: 'GET', url: '/api/history', headers: asAdmin });
    expect(response.json<{ items: HistoryEntry[] }>().items).toEqual([
      expect.objectContaining({ titleName: 'Starfall Odyssey' }),
    ]);
  });
});
