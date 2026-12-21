import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { problemTypes } from '@arrhub/contracts';
import type { Problem } from '@arrhub/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { Config } from '../../config/config.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import settingsFeature from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const base = resolve(tmpdir(), 'arrhub-settings-test');
const films = join(base, 'films');
const anime = join(base, 'anime');

const start = async (config: Partial<Config> = {}) => {
  let seen: Config | undefined;
  const server = await createTestApp({
    config,
    features: {
      settings: settingsFeature,
      // Sees the config every other feature sees.
      probe: (context) => {
        seen = context.config;
      },
    },
  });
  cleanups.push(() => server.app.close());
  const send = async (method: 'GET' | 'PATCH', payload?: object) => {
    const response = await server.app.inject({
      method,
      url: '/api/settings',
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  const mediaRoots = () => seen?.mediaRoots;
  return { ...server, send, mediaRoots };
};

const errorPaths = (body: unknown) => (body as Problem).errors?.map(({ path }) => path);

describe('general settings', () => {
  it('starts empty, and saves what it is sent under the general key', async () => {
    const { send, database } = await start();
    expect(await send('GET')).toEqual({
      status: 200,
      body: { mediaFolders: [], pathMappings: [], defaultQualityProfiles: {}, addresses: {} },
    });
    const profile = database.qualityProfiles.create({
      name: 'HD',
      allowedQualities: ['Bluray-1080p'],
      sizeLimits: [],
      allowUpgrades: false,
    });
    const full = {
      mediaFolders: [{ mediaType: 'film', path: films }],
      pathMappings: [{ downloadClientPath: '/data/torrents', serverPath: join(base, 'dl') }],
      defaultQualityProfiles: { film: profile.id },
      flareSolverrUrl: 'http://192.168.1.10:8191/',
      seedRatio: 2,
      seedMinutes: 10_080,
      addresses: { lan: 'http://192.168.1.5:4848/' },
    };
    expect(await send('PATCH', full)).toEqual({ status: 200, body: full });
    expect(await send('GET')).toEqual({ status: 200, body: full });
    // The importer reads the same key and shape.
    expect(database.settings.get('general', z.unknown())).toEqual(full);
  });

  it('refuses a default profile that is for another media type', async () => {
    const { send, database } = await start();
    const seriesOnly = database.qualityProfiles.create({
      name: 'Series HD',
      mediaType: 'series',
      allowedQualities: ['Bluray-1080p'],
      sizeLimits: [],
      allowUpgrades: false,
    });
    const refused = await send('PATCH', { defaultQualityProfiles: { film: seriesOnly.id } });
    expect(refused.status).toBe(400);
    expect((refused.body as Problem).errors).toEqual([
      { path: 'body.defaultQualityProfiles.film', message: 'that quality profile is for series' },
    ]);
    expect(
      (await send('PATCH', { defaultQualityProfiles: { series: seriesOnly.id } })).status,
    ).toBe(200);
  });

  it('fills in what another feature left out of the saved settings', async () => {
    const { send, database } = await start();
    const mapping = { downloadClientPath: '/data', serverPath: join(base, 'data') };
    database.settings.set('general', { pathMappings: [mapping], unknown: true });
    expect((await send('GET')).body).toEqual({
      mediaFolders: [],
      pathMappings: [mapping],
      defaultQualityProfiles: {},
      addresses: {},
    });
  });

  it('merges a partial patch, replaces lists and removes what is null', async () => {
    const { send } = await start();
    await send('PATCH', {
      mediaFolders: [{ mediaType: 'film', path: films }],
      flareSolverrUrl: 'http://127.0.0.1:8191/',
      seedRatio: 1.5,
    });
    const patched = await send('PATCH', {
      mediaFolders: [{ mediaType: 'anime', path: anime }],
      seedRatio: null,
      addresses: { tailscale: 'https://arrhub.tail.ts.net/' },
    });
    expect(patched).toEqual({
      status: 200,
      body: {
        mediaFolders: [{ mediaType: 'anime', path: anime }],
        pathMappings: [],
        defaultQualityProfiles: {},
        flareSolverrUrl: 'http://127.0.0.1:8191/',
        addresses: { tailscale: 'https://arrhub.tail.ts.net/' },
      },
    });
  });

  it('refuses a patch that is not valid, and saves none of it', async () => {
    const { send } = await start({ mediaRoots: [films] });
    // The root is named for films, so it is the film folder from the start.
    const saved = [{ mediaType: 'film', path: films }];
    await vi.waitFor(async () => {
      expect((await send('GET')).body).toMatchObject({ mediaFolders: saved });
    });
    const refused = await send('PATCH', {
      mediaFolders: [
        { mediaType: 'film', path: join(films, 'hd') },
        { mediaType: 'anime', path: anime },
        { mediaType: 'series', path: 'relative/series' },
      ],
      defaultQualityProfiles: { film: '00000000-0000-4000-8000-000000000000' },
    });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ type: problemTypes.validationFailed, status: 400 });
    expect(errorPaths(refused.body)).toEqual([
      'body.mediaFolders.1.path',
      'body.mediaFolders.2.path',
      'body.defaultQualityProfiles.film',
    ]);
    expect((refused.body as Problem).detail).toContain('must be inside one of the media roots');

    const badUrl = await send('PATCH', { flareSolverrUrl: 'ftp://example.com', seedMinutes: 1.5 });
    expect(badUrl.status).toBe(400);
    expect(errorPaths(badUrl.body)).toEqual(['body.flareSolverrUrl', 'body.seedMinutes']);
    expect((await send('PATCH', { surprise: true })).status).toBe(400);

    expect((await send('GET')).body).toMatchObject({ mediaFolders: saved });
  });

  it('counts saved media folders as media roots when none are configured', async () => {
    const { send, mediaRoots } = await start();
    expect(mediaRoots()).toEqual([]);
    await send('PATCH', {
      mediaFolders: [
        { mediaType: 'film', path: films },
        { mediaType: 'anime', path: anime },
      ],
    });
    expect(mediaRoots()).toEqual([films, anime]);
    await send('PATCH', { mediaFolders: [{ mediaType: 'anime', path: anime }] });
    expect(mediaRoots()).toEqual([anime]);
  });

  it('keeps only the configured media roots when there are some', async () => {
    const { send, mediaRoots } = await start({ mediaRoots: [base] });
    await send('PATCH', { mediaFolders: [{ mediaType: 'film', path: films }] });
    expect(mediaRoots()).toEqual([base]);
    // A folder in the configured root replaces another freely.
    expect(
      (await send('PATCH', { mediaFolders: [{ mediaType: 'film', path: anime }] })).status,
    ).toBe(200);
  });
});

describe('library folders', () => {
  /** A temporary media root holding these folders. */
  const mediaRoot = async (...folders: string[]) => {
    const root = await mkdtemp(join(tmpdir(), 'arrhub-media-root-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    for (const folder of folders) await mkdir(join(root, folder), { recursive: true });
    return root;
  };

  const openItems = (server: Awaited<ReturnType<typeof start>>) =>
    server.database.attention.listOpen().filter(({ kind }) => kind === 'media_folder_missing');

  it('finds a folder for each type in the media roots on start, and asks for nothing', async () => {
    const root = await mediaRoot('Movies', 'TV Shows', 'Anime', 'Downloads');
    const server = await start({ mediaRoots: [root] });
    await server.app.ready();
    await vi.waitFor(async () => {
      expect((await server.send('GET')).body).toMatchObject({
        mediaFolders: [
          { mediaType: 'film', path: join(root, 'Movies') },
          { mediaType: 'series', path: join(root, 'TV Shows') },
          { mediaType: 'anime', path: join(root, 'Anime') },
        ],
      });
    });
    expect(server.lines.join('\n')).toContain('as the film folder, from the media roots');
    await vi.waitFor(() => {
      expect(server.database.attention.listOpen()).toEqual([]);
    });
  });

  it('asks in Needs attention for the types it could not find, until they are saved', async () => {
    const root = await mediaRoot('Movies', 'Series', 'TV');
    const server = await start({ mediaRoots: [root] });
    await server.app.ready();
    await vi.waitFor(() => {
      expect(openItems(server)).toHaveLength(1);
    });
    const [item] = openItems(server);
    if (!item) throw new Error('no item');
    expect(item).toMatchObject({
      kind: 'media_folder_missing',
      message: expect.stringMatching(
        /^Choose series and anime folders in Settings > Media folders/u,
      ) as string,
      offers: [],
    });
    expect(item.titleId).toBeUndefined();
    expect(server.lines.join('\n')).toContain('Several folders could hold series');
    const { mediaFolders } = (await server.send('GET')).body as { mediaFolders: object[] };
    expect(mediaFolders).toEqual([{ mediaType: 'film', path: join(root, 'Movies') }]);

    // One more type saved: the same item, now asking for the other.
    await server.send('PATCH', {
      mediaFolders: [...mediaFolders, { mediaType: 'series', path: join(root, 'TV') }],
    });
    expect(openItems(server)).toEqual([
      expect.objectContaining({
        id: item.id,
        message: expect.stringMatching(/^Choose an anime folder/u) as string,
      }),
    ]);
    const saved = await server.send('PATCH', {
      mediaFolders: [
        ...mediaFolders,
        { mediaType: 'series', path: join(root, 'TV') },
        { mediaType: 'anime', path: join(root, 'Anime') },
      ],
    });
    expect(saved.status).toBe(200);
    expect(openItems(server)).toEqual([]);
    expect(server.database.attention.get(item.id)).toMatchObject({ resolved: true });

    // Taken away again, it asks again.
    await server.send('PATCH', { mediaFolders: [] });
    expect(openItems(server)).toHaveLength(1);
  });

  it('leaves a saved folder alone, and asks for nothing when every type has one', async () => {
    const root = await mediaRoot('Movies', 'TV', 'Anime');
    const server = await start({ mediaRoots: [root] });
    const own = [
      { mediaType: 'film', path: join(root, 'Movies', 'HD') },
      { mediaType: 'series', path: join(root, 'TV') },
      { mediaType: 'anime', path: join(root, 'Anime') },
    ];
    server.database.settings.set('general', { mediaFolders: own });
    await server.app.ready();
    // Closing waits for what runs on start.
    await server.app.close();
    expect(
      server.database.settings.get('general', z.object({ mediaFolders: z.unknown() })),
    ).toEqual({
      mediaFolders: own,
    });
    expect(openItems(server)).toEqual([]);
    expect(server.lines.join('\n')).not.toContain('from the media roots');
  });

  it('asks for every type when there are no media roots and nothing is saved', async () => {
    const server = await start();
    await server.app.ready();
    await vi.waitFor(() => {
      expect(openItems(server)).toHaveLength(1);
    });
    expect(openItems(server)[0]?.message).toMatch(/^Choose film, series and anime folders/u);
  });
});
