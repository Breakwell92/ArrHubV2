import { randomUUID } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PluginError } from '@arrhub/contracts';
import type { QueueItem } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { generalSettingsKey } from './importer.js';
import { hash, startQueueServer } from './testing.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
const start = () => startQueueServer(cleanups);

describe('the queue', () => {
  it('lists downloads as the poll finds them, and imports finished ones', async () => {
    const { app, send, events, finish, library: root, title } = await start();
    await app.importer.poll();
    const listed = await send('GET', '/api/queue');
    expect(listed).toMatchObject({
      status: 200,
      body: { total: 1, items: [{ titleName: 'Heat', status: 'downloading', progress: 0.2 }] },
    });
    expect(events.filter(({ type }) => type === 'queue_progress')).toHaveLength(1);

    finish();
    await app.importer.poll();
    const folder = join(root, 'Films', 'Heat (1995)');
    expect(await readdir(folder)).toEqual([expect.stringMatching(/^Heat \(1995\).*\.mkv$/)]);
    const done = events.find((event) => event.type === 'import_done');
    expect(done?.result.status).toBe('imported');

    // Imported downloads leave the queue unless asked for.
    expect((await send('GET', '/api/queue')).body).toEqual({ items: [], total: 0 });
    const imported = await send('GET', '/api/queue?status=imported');
    const [item] = (imported.body as { items: QueueItem[] }).items;
    expect(item).toMatchObject({ status: 'imported', importResult: { status: 'imported' } });

    const titleDetail = await send('GET', `/api/library/${title.id}`);
    expect(titleDetail.body).toMatchObject({ status: 'downloaded' });
  });

  it("shows who picked each download and why, as the poll's events do", async () => {
    const { app, send, events } = await start();
    await app.importer.poll();
    const pick = {
      pickedBy: 'ai',
      reason: '1080p BluRay, 10 GB, 40 seeders; the only one with English audio',
    };
    expect((await send('GET', '/api/queue')).body).toMatchObject({ items: [{ pick }] });
    const progress = events.find((event) => event.type === 'queue_progress');
    expect(progress).toMatchObject({ items: [{ pick }] });
  });

  it('removes a download with its data, blocklists it and searches again', async () => {
    const { app, send, client, database, searches, title } = await start();
    await app.importer.poll();
    const [item] = database.downloads.list();
    const removed = await send(
      'DELETE',
      `/api/queue/${item?.id ?? ''}?blocklist=true&searchAgain=true`,
    );
    expect(removed.status).toBe(204);
    expect(client.calls.at(-1)).toMatchObject({
      method: 'remove',
      args: [hash, { deleteData: true }],
    });
    expect(database.blocklist.list()).toHaveLength(1);
    expect(searches).toEqual([{ titleId: title.id }]);
    expect((await send('GET', '/api/queue')).body).toEqual({ items: [], total: 0 });

    const missing = await send('DELETE', `/api/queue/${item?.id ?? ''}`);
    expect(missing.status).toBe(404);
  });

  it('answers 502 when qBittorrent cannot remove it', async () => {
    const { app, send, client, database } = await start();
    await app.importer.poll();
    const [item] = database.downloads.list();
    client.fail('listByTag', new PluginError('unreachable', 'qBittorrent did not answer'));
    const failed = await send('DELETE', `/api/queue/${item?.id ?? ''}`);
    expect(failed).toMatchObject({ status: 502, body: { title: 'qBittorrent did not answer' } });
  });

  it('tries a failed import again now, and says whether it worked', async () => {
    const { app, send, database, finish, library: root } = await start();
    // Without the path mapping, the files can't be found.
    const general = database.settings.get(generalSettingsKey, z.looseObject({})) ?? {};
    database.settings.set(generalSettingsKey, { ...general, pathMappings: [] });
    finish();
    await app.importer.poll();
    const [item] = database.downloads.list();
    const url = `/api/queue/${item?.id ?? ''}/import`;

    const again = await send('POST', url);
    expect(again).toMatchObject({
      status: 200,
      body: {
        id: item?.id,
        importResult: {
          status: 'failed',
          error: expect.stringContaining('add a path mapping') as unknown,
        },
        error: expect.stringMatching(/^Import failed: .*add a path mapping/) as unknown,
      },
    });

    database.settings.set(generalSettingsKey, general);
    const imported = await send('POST', url);
    expect(imported).toMatchObject({
      status: 200,
      body: { status: 'imported', importResult: { status: 'imported' } },
    });
    expect(imported.body).not.toHaveProperty('error');
    expect(await readdir(join(root, 'Films', 'Heat (1995)'))).toHaveLength(1);

    // Nothing failed now, and an unknown download is not there.
    expect((await send('POST', url)).status).toBe(409);
    expect((await send('POST', `/api/queue/${randomUUID()}/import`)).status).toBe(404);
  });

  it('refuses a download still downloading, and answers 502 when qBittorrent is down', async () => {
    const { app, send, client, database } = await start();
    await app.importer.poll();
    const [item] = database.downloads.list();
    const url = `/api/queue/${item?.id ?? ''}/import`;
    expect(await send('POST', url)).toMatchObject({
      status: 409,
      body: { title: 'Only a failed import can be tried again' },
    });
    client.fail('listByTag', new PluginError('unreachable', 'qBittorrent did not answer'));
    expect(await send('POST', url)).toMatchObject({
      status: 502,
      body: { title: 'qBittorrent did not answer' },
    });
  });

  it('never writes outside the media roots', async () => {
    const { app, database, title, finish } = await start();
    const outside = join(tmpdir(), 'arrhub-not-a-root');
    database.titles.update(title.id, { rootFolder: outside });
    finish();
    await app.importer.poll();
    await expect(stat(outside)).rejects.toThrow();
    expect(database.downloads.list()[0]?.error).toMatch(/not inside a media root/);
  });
});
