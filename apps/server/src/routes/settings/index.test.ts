import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { problemTypes } from '@arrhub/contracts';
import type { Problem } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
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

    expect((await send('GET')).body).toMatchObject({ mediaFolders: [] });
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
