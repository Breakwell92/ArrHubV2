import type { HistoryEntry } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { startQueueServer } from '../queue/testing.js';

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
});
