import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineFeature } from '../../app/feature.js';
import type { JobScheduler } from '../../jobs/jobs.js';
import { createTestApp } from '../../testing/app.js';
import { startFakeHttp } from '../../testing/fake-http.js';
import { maxImageBytes } from './download.js';
import { imagePath } from './image-address.js';
import { createImagesFeature } from './index.js';

const poster = 'https://image.tmdb.org/t/p/w500/6FfCtAuVAW8XJjZ7eWeLibRLWTw.jpg';
const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(24, 1)]);

const folders: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const start = async (answer: () => Response | Promise<Response> = () => image(png)) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'arrhub-images-'));
  folders.push(dataDir);
  const fetch = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(answer()),
  );
  let jobs: JobScheduler | undefined;
  const probe = defineFeature((context) => {
    jobs = context.jobs;
  });
  const images = createImagesFeature({ fetch: fetch as unknown as typeof globalThis.fetch });
  const server = await createTestApp({ config: { dataDir }, features: { images, probe } });
  const get = (path: string) => server.app.inject({ method: 'GET', url: path });
  const stored = () => readdirSync(join(dataDir, 'cache', 'images'));
  if (!jobs) throw new Error('the probe did not run');
  return { ...server, fetch, get, stored, jobs, dataDir };
};

const image = (bytes: Buffer, type = 'image/png', headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(bytes), { headers: { 'content-type': type, ...headers } });

describe('imagePath', () => {
  it('hands out a stable path for a known image, needing no token', async () => {
    const { database, get } = await start();
    const path = imagePath({ database, config: {} }, poster);
    expect(path).toMatch(/^\/api\/images\/[\w-]{32}$/);
    expect(imagePath({ database, config: {} }, poster)).toBe(path);
    expect((await get(path ?? '')).statusCode).toBe(200);
  });

  it('accepts an IGDB cover', async () => {
    const { database } = await start();
    const cover = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1wyy.jpg';
    expect(imagePath({ database, config: {} }, cover)).toMatch(/^\/api\/images\/[\w-]{32}$/);
  });

  it.each([
    'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front-500',
    'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front',
    'https://coverartarchive.org/release/30702389-5c67-4438-9ea0-2351c8de0f1d/30730533321-500.jpg',
    'https://coverartarchive.org/release/30702389-5c67-4438-9ea0-2351c8de0f1d/43287476628.png',
  ])('accepts the album cover %s', async (cover) => {
    const { database } = await start();
    expect(imagePath({ database, config: {} }, cover)).toMatch(/^\/api\/images\/[\w-]{32}$/);
  });

  it.each([
    undefined,
    'not a url',
    'http://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front-500',
    'https://coverartarchive.org.evil.example/release-group/b1392450-e666-3926-a536-22c65f834433/front',
    'https://evilcoverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front',
    'https://coverartarchive.org:8443/release-group/b1392450-e666-3926-a536-22c65f834433/front',
    'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front?x=1',
    'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433',
    'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front-99',
    'https://coverartarchive.org/release-group/not-an-id/front',
    'https://coverartarchive.org/release/30702389-5c67-4438-9ea0-2351c8de0f1d/1.svg',
    'https://coverartarchive.org/release/30702389-5c67-4438-9ea0-2351c8de0f1d/../../a.jpg',
    'https://coverartarchive.org/artist/30702389-5c67-4438-9ea0-2351c8de0f1d/front',
    'https://archive.org/download/mbid-30702389-5c67-4438-9ea0-2351c8de0f1d/a.jpg',
    'https://images.igdb.com/igdb/image/upload/t_cover_big/../a.jpg',
    'https://images.igdb.com/other/a.jpg',
    'http://image.tmdb.org/t/p/w500/a.jpg',
    'https://image.tmdb.org:8443/t/p/w500/a.jpg',
    'https://user@image.tmdb.org/t/p/w500/a.jpg',
    'https://image.tmdb.org/t/p/w500/a.jpg?x=1',
    'https://image.tmdb.org/t/p/w500/a.svg',
    'https://image.tmdb.org/t/p/w500/../../a.jpg',
    'https://image.tmdb.org.evil.example/t/p/w500/a.jpg',
    'https://example.com/t/p/w500/a.jpg',
    'https://127.0.0.1/t/p/w500/a.jpg',
  ])('refuses %s', async (address) => {
    const { database } = await start();
    expect(imagePath({ database, config: {} }, address)).toBeUndefined();
  });
});

describe('GET /api/images/:imageId', () => {
  it('fetches an image once, then serves it from disk', async () => {
    const { database, fetch, get, stored } = await start();
    const path = imagePath({ database, config: {} }, poster) ?? '';
    const [first, second] = await Promise.all([get(path), get(path)]);
    const third = await get(path);
    for (const response of [first, second, third]) {
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('image/png');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['cache-control']).toContain('max-age=');
      expect(response.rawPayload.equals(png)).toBe(true);
    }
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0].href).toBe(poster);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
    expect(stored()).toEqual([`${path.split('/').at(-1) ?? ''}.png`]);
  });

  it('serves an album cover through the Internet Archive redirects', async () => {
    const group = 'b1392450-e666-3926-a536-22c65f834433';
    const cover = `https://coverartarchive.org/release-group/${group}/front-500`;
    const archive = `https://archive.org/download/mbid-${group}/index.png`;
    const mirror = `https://ia800505.us.archive.org/3/items/mbid-${group}/index.png`;
    const answers = [archive, mirror].map(
      (location) => () => new Response(null, { status: 302, headers: { location } }),
    );
    const { database, fetch, get } = await start(() => (answers.shift() ?? (() => image(png)))());
    const response = await get(imagePath({ database, config: {} }, cover) ?? '');
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload.equals(png)).toBe(true);
    expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([cover, archive, mirror]);
  });

  it('refuses an album cover redirected anywhere else', async () => {
    const cover =
      'https://coverartarchive.org/release-group/b1392450-e666-3926-a536-22c65f834433/front-500';
    const { database, fetch, get, stored } = await start(
      () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/a.png' } }),
    );
    const response = await get(imagePath({ database, config: {} }, cover) ?? '');
    expect(response.statusCode).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(stored()).toEqual([]);
  });

  it('answers 404 for an id it never handed out, without fetching', async () => {
    const { fetch, get } = await start();
    const guessed = createHash('sha256').update(poster).digest('base64url').slice(0, 32);
    for (const id of [guessed, 'nothing', 'a'.repeat(32)]) {
      expect((await get(`/api/images/${id}`)).statusCode).toBe(404);
    }
    expect((await get('/api/images/..%2Fetc')).statusCode).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['a page', () => image(Buffer.from('<html></html>'), 'text/html')],
    ['an SVG', () => image(Buffer.from('<svg/>'), 'image/svg+xml')],
    ['a page that says it is a PNG', () => image(Buffer.from('<html></html>'))],
    ['a missing image', () => new Response('gone', { status: 404 })],
    ['a big image', () => image(png, 'image/png', { 'content-length': String(maxImageBytes + 1) })],
    ['a big image of no stated size', () => image(Buffer.alloc(maxImageBytes + 1))],
    [
      'a failure',
      () => {
        throw new TypeError('fetch failed');
      },
    ],
  ])('refuses %s', async (_name, answer) => {
    const { database, get, stored, lines } = await start(answer);
    const response = await get(imagePath({ database, config: {} }, poster) ?? '');
    expect(response.statusCode).toBe(404);
    expect(stored()).toEqual([]);
    expect(lines.join('')).toContain('an image could not be fetched');
  });

  it("keeps IGDB's images and their addresses a day at most, apart from the others", async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00Z'), toFake: ['Date'] });
    const { database, get, dataDir, jobs, fetch } = await start();
    const cover = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1wyy.jpg';
    const path = imagePath({ database, config: {} }, cover) ?? '';
    const response = await get(path);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('public, max-age=86400');
    const igdbFolder = join(dataDir, 'cache', 'images-igdb');
    expect(readdirSync(igdbFolder)).toHaveLength(1);

    vi.setSystemTime(new Date('2026-12-21T12:00:01Z'));
    // The address has gone, so it is not served, and the image is pruned from disk.
    expect((await get(path)).statusCode).toBe(404);
    jobs.runNow('cache.prune');
    await vi.waitFor(() => {
      expect(readdirSync(igdbFolder)).toEqual([]);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('prunes the response cache', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T12:00:00Z'), toFake: ['Date'] });
    const { database, jobs } = await start();
    database.cache.set('tmdb', 'old', 1, 60);
    database.cache.set('tmdb', 'new', 1, 3600);
    vi.setSystemTime(new Date('2026-12-20T12:30:00Z'));
    jobs.runNow('cache.prune');
    await vi.waitFor(() => {
      expect(jobs.lastRunAt('cache.prune')).toBeDefined();
    });
    expect(database.cache.prune()).toBe(0);
    expect(database.cache.get('tmdb', 'new')).toBe(1);
  });

  it('fetches TMDB images from the configured address, and only from there', async () => {
    const fake = await startFakeHttp((_request, response) => {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(png);
    });
    try {
      const dataDir = mkdtempSync(join(tmpdir(), 'arrhub-images-'));
      folders.push(dataDir);
      const config = { dataDir, tmdbImageUrl: `${fake.url}/t/p/` };
      const { app, database } = await createTestApp({
        config,
        features: { images: createImagesFeature() },
      });
      const sources = { database, config };
      const path = imagePath(sources, `${fake.url}/t/p/w500/poster.png`) ?? '';
      const response = await app.inject({ method: 'GET', url: path });
      expect(response.statusCode).toBe(200);
      expect(response.rawPayload.equals(png)).toBe(true);
      expect(fake.requests.map(({ url }) => url)).toEqual(['/t/p/w500/poster.png']);

      const other = new URL(fake.url);
      other.port = String(Number(other.port) + 1);
      for (const address of [
        poster,
        `${fake.url}/t/p/w500/poster.png?x=1`,
        `${fake.url}/t/p/w500/a.svg`,
        `${fake.url}/t/p/w500/../../a.png`,
        `${fake.url}/other/w500/a.png`,
        `${other.origin}/t/p/w500/a.png`,
        `https://127.0.0.1:${new URL(fake.url).port}/t/p/w500/a.png`,
      ]) {
        expect(imagePath(sources, address)).toBeUndefined();
      }
    } finally {
      await fake.close();
    }
  });
});
