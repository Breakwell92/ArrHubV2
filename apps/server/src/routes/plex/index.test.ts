import { randomUUID } from 'node:crypto';
import type { ImportResult, PlexConfig, PlexTestResult } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import { generalSettingsKey, readSettings } from '../settings/general.js';
import { createPlexFeature } from './index.js';

const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const plexUrl = 'http://127.0.0.1:32400';
const token = 'plex-token-123';

/** A Plex with two libraries that records every request. */
const fakePlex = (answer?: (url: URL) => Response | undefined) => {
  const requests: { url: URL; token: string | null; redirect?: RequestInit['redirect'] }[] = [];
  const fetcher = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const given = new Headers(init?.headers).get('X-Plex-Token');
    requests.push({ url, token: given, ...(init?.redirect && { redirect: init.redirect }) });
    const special = answer?.(url);
    if (special) return Promise.resolve(special);
    if (given !== token) return Promise.resolve(new Response('', { status: 401 }));
    if (url.pathname === '/library/sections') {
      return Promise.resolve(
        Response.json({
          MediaContainer: {
            Directory: [
              {
                key: '1',
                title: 'Movies',
                type: 'movie',
                Location: [{ path: '/mnt/Backups/Movies' }],
              },
              {
                key: 2,
                title: 'TV Shows',
                type: 'show',
                Location: [{ path: '/mnt/Backups/TV Shows' }],
              },
            ],
          },
        }),
      );
    }
    return Promise.resolve(new Response(''));
  });
  return { fetcher, requests };
};

const start = async (plex = fakePlex(), batchMs = 0) => {
  let events: FeatureContext['events'] | undefined;
  const probe = defineFeature((context) => {
    events = context.events;
  });
  const test = await createTestApp({
    features: { plex: createPlexFeature({ fetch: plex.fetcher, batchMs }), probe },
    config: { defaultIndexers: false },
  });
  closers.push(() => test.app.close());
  await test.app.ready();
  const send = async (method: 'GET' | 'PATCH' | 'POST', url: string, payload?: object) => {
    const response = await test.app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  const imported = (...paths: string[]) => {
    const result = {
      id: randomUUID(),
      downloadItemId: randomUUID(),
      grabId: randomUUID(),
      titleId: randomUUID(),
      status: 'imported',
      files: paths.map((path) => ({
        sourcePath: `/dl/${path}`,
        destinationPath: path,
        sizeBytes: 1,
      })),
      createdAt: new Date().toISOString(),
    } as unknown as ImportResult;
    events?.publish({ type: 'import_done', result });
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  return { ...test, send, imported, settle, plex };
};

describe('Plex', () => {
  it('keeps the token without ever sending it back', async () => {
    const { send } = await start();
    expect((await send('GET', '/api/plex')).body).toEqual({ hasToken: false });
    const saved = await send('PATCH', '/api/plex', { url: plexUrl, token });
    expect(saved.body).toEqual({ url: plexUrl, hasToken: true });
    expect(JSON.stringify((await send('GET', '/api/plex')).body)).not.toContain(token);
  });

  it('forgets the token when the address moves to another server', async () => {
    const { send } = await start();
    await send('PATCH', '/api/plex', { url: plexUrl, token });
    const moved = await send('PATCH', '/api/plex', { url: 'http://elsewhere:32400' });
    expect((moved.body as PlexConfig).hasToken).toBe(false);
  });

  it('keeps a token given before the address', async () => {
    const { send } = await start();
    await send('PATCH', '/api/plex', { token });
    const saved = await send('PATCH', '/api/plex', { url: plexUrl });
    expect((saved.body as PlexConfig).hasToken).toBe(true);
  });

  it("lists Plex's libraries and says which media folder none holds", async () => {
    const { send, database } = await start();
    database.settings.set(generalSettingsKey, {
      ...readSettings(database),
      mediaFolders: [
        { mediaType: 'film', path: '/mnt/Backups/Movies' },
        { mediaType: 'anime', path: '/mnt/Backups/Anime' },
      ],
    });
    const { body } = (await send('POST', '/api/plex/test', { url: plexUrl, token })) as {
      body: PlexTestResult;
    };
    expect(body.ok).toBe(true);
    expect(body.sections).toEqual([
      { id: '1', title: 'Movies', type: 'movie', folders: ['/mnt/Backups/Movies'] },
      { id: '2', title: 'TV Shows', type: 'show', folders: ['/mnt/Backups/TV Shows'] },
    ]);
    expect(body.message).toBe(
      'Plex has 2 libraries, but none holds /mnt/Backups/Anime, so imports there are not scanned.',
    );
  });

  it('says when Plex refuses the token', async () => {
    const { send } = await start();
    const { body } = await send('POST', '/api/plex/test', { url: plexUrl, token: 'wrong-token' });
    expect(body).toEqual({
      ok: false,
      message: 'Plex refused the token. Give a token from Plex.',
      sections: [],
    });
  });

  it('asks Plex to scan each imported folder once, in its own library', async () => {
    const { send, imported, settle, plex } = await start();
    await send('PATCH', '/api/plex', { url: plexUrl, token });
    imported(
      '/mnt/Backups/TV Shows/Arrow/Season 7/Arrow - S07E09.mkv',
      '/mnt/Backups/TV Shows/Arrow/Season 7/Arrow - S07E10.mkv',
    );
    imported('/mnt/Backups/Movies/Apex (2026)/Apex (2026).mkv');
    imported('/srv/elsewhere/Film/Film.mkv');
    await settle();
    const scans = plex.requests
      .filter(({ url }) => url.pathname.endsWith('/refresh'))
      .map(({ url }) => `${url.pathname} ${url.searchParams.get('path') ?? ''}`);
    expect(scans).toEqual([
      '/library/sections/2/refresh /mnt/Backups/TV Shows/Arrow/Season 7',
      '/library/sections/1/refresh /mnt/Backups/Movies/Apex (2026)',
    ]);
  });

  it('never follows a redirect, which would carry the token elsewhere', async () => {
    const { send, plex } = await start();
    await send('POST', '/api/plex/test', { url: plexUrl, token });
    expect(plex.requests.map(({ redirect }) => redirect)).toEqual(['error']);
  });

  it('scans imports still gathering when ArrHub stops', async () => {
    const plex = fakePlex();
    const { send, imported, app } = await start(plex, 60_000);
    await send('PATCH', '/api/plex', { url: plexUrl, token });
    imported('/mnt/Backups/Movies/Apex (2026)/Apex (2026).mkv');
    await app.close();
    expect(plex.requests.some(({ url }) => url.pathname.endsWith('/refresh'))).toBe(true);
  });

  it('logs a failed scan and goes on', async () => {
    const { send, imported, settle, lines } = await start(
      fakePlex((url) =>
        url.pathname.endsWith('/refresh') ? new Response('', { status: 500 }) : undefined,
      ),
    );
    await send('PATCH', '/api/plex', { url: plexUrl, token });
    imported('/mnt/Backups/Movies/Apex (2026)/Apex (2026).mkv');
    await settle();
    expect(lines.some((line) => line.includes('Plex could not be asked to scan a folder'))).toBe(
      true,
    );
  });

  it('asks nothing while Plex is not set up', async () => {
    const { imported, settle, plex } = await start();
    imported('/mnt/Backups/Movies/Apex (2026)/Apex (2026).mkv');
    await settle();
    expect(plex.requests).toEqual([]);
  });
});
