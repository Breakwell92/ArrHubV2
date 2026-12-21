import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ArrImportPreview,
  ArrImportRequest,
  ArrImportResult,
  Indexer,
  MetadataChildren,
  MetadataTitle,
  Settings,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { type FakeArr, startFakeArr } from '@arrhub/migrate-arr/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Feature } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import indexers from '../indexers/index.js';
import language from '../language/index.js';
import library from '../library/index.js';
import quality from '../quality/index.js';
import settings from '../settings/index.js';
import migrate from './index.js';

type Answer<T> = { status: number; body: T };

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const film = (title: string, year: number, tmdb: string): { title: MetadataTitle } => ({
  title: { mediaType: 'film', title, year, externalIds: { tmdb }, alternativeTitles: [] },
});
const severance: MetadataTitle = {
  mediaType: 'series',
  title: 'Severance',
  year: 2022,
  externalIds: { tmdb: '95396', tvdb: '371980', imdb: 'tt11280740' },
  alternativeTitles: [],
};
const children: MetadataChildren = {
  kind: 'episodes',
  seasons: [{ seasonNumber: 0 }, { seasonNumber: 1 }, { seasonNumber: 2 }],
  episodes: [
    { seasonNumber: 0, episodeNumber: 1 },
    { seasonNumber: 1, episodeNumber: 1, airDate: '2022-02-18' },
    { seasonNumber: 1, episodeNumber: 2, airDate: '2022-02-18' },
    { seasonNumber: 2, episodeNumber: 1, airDate: '2025-01-17' },
  ],
};

const start = async () => {
  const media = await mkdtemp(join(tmpdir(), 'arrhub-migrate-'));
  cleanups.push(() => rm(media, { recursive: true, force: true }));
  // What the apps have on disk, under the folder this server sees as /data/media.
  const duneFile = join(media, 'movies', 'Dune Part Two (2024)', 'Dune Part Two (2024).mkv');
  const episodeFile = join(media, 'tv', 'Severance', 'Season 01', 'Severance - S01E01.mkv');
  for (const file of [duneFile, episodeFile]) {
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, 'video');
  }

  const apps: FakeArr[] = [];
  for (const app of ['radarr', 'sonarr', 'prowlarr'] as const) {
    const fake = await startFakeArr(app);
    cleanups.push(() => fake.close());
    apps.push(fake);
  }
  const tmdb = new FakeMetadataProvider({
    entries: [
      film('Dune: Part Two', 2024, '693134'),
      film('Amélie', 2001, '194'),
      film('Arrival', 2016, '329865'),
      film('Parasite', 2019, '496243'),
      { title: severance, children },
    ],
  });
  const features: Record<string, Feature> = {
    indexers,
    language,
    library,
    migrate,
    quality,
    settings,
    'metadata-tmdb': (context) => {
      context.registry.metadata.register(tmdb);
    },
  };
  const server = await createTestApp({ features });
  cleanups.push(() => server.app.close());
  const send = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const response = await server.app.inject({
      method,
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  const request: ArrImportRequest = {
    connections: apps.map(({ connection }) => connection),
    folderMappings: [{ from: '/data/media', to: media }],
    recordFiles: true,
  };
  return { ...server, apps, send, request, media, duneFile, episodeFile };
};

describe('importing from the *arr apps', () => {
  it('shows a dry run that changes nothing, then imports through the add flows', async () => {
    const { apps, send, request, database, lines, media, duneFile, episodeFile } = await start();
    const before = await stat(duneFile);

    const dry = (await send(
      'POST',
      '/api/migrate/arr/dry-run',
      request,
    )) as Answer<ArrImportPreview>;
    expect(dry.status).toBe(200);
    expect(dry.body.sources.every(({ ok }) => ok)).toBe(true);
    expect(dry.body.mediaFolders).toEqual([
      {
        name: join(media, 'movies'),
        action: 'add',
        mediaType: 'film',
        reason: '/data/media/movies in the app',
      },
      {
        name: join(media, 'tv'),
        action: 'add',
        mediaType: 'series',
        reason: '/data/media/tv in the app',
      },
    ]);
    // The default indexers are there already, so Prowlarr's settings update them.
    expect(dry.body.indexers.filter(({ action }) => action !== 'skip')).toEqual([
      {
        name: 'The Pirate Bay',
        action: 'update',
        reason: 'Takes on whether it is on, and its priority',
      },
      { name: 'YTS', action: 'update', reason: 'Takes on whether it is on, and its priority' },
    ]);
    expect(database.titles.list()).toEqual([]);
    const saved = (await send('GET', '/api/settings')) as Answer<Settings>;
    expect(saved.body.mediaFolders).toEqual([]);

    const imported = (await send(
      'POST',
      '/api/migrate/arr/import',
      request,
    )) as Answer<ArrImportResult>;
    expect(imported.status).toBe(200);
    expect(imported.body).toEqual({
      added: { titles: 5, indexers: 0, qualityProfiles: 0, mediaFolders: 2, files: 2 },
      // V2's own default profiles have these names, so they take on the apps' settings.
      updated: { titles: 0, indexers: 2, qualityProfiles: 3, mediaFolders: 0, files: 0 },
      failed: [],
    });

    const profile = database.qualityProfiles.list().find(({ name }) => name === 'Films HD-1080p');
    expect(profile).toMatchObject({
      allowedQualities: ['HDTV-1080p', 'WEBDL-1080p', 'WEBRip-1080p', 'Bluray-1080p'],
      upgradeUntilQuality: 'Bluray-1080p',
      allowUpgrades: true,
    });
    const titles = database.titles.list();
    const dune = titles.find(({ externalIds }) => externalIds.tmdb === '693134');
    expect(dune).toMatchObject({
      title: 'Dune: Part Two',
      monitored: true,
      qualityProfileId: profile?.id,
      rootFolder: join(media, 'movies'),
    });
    expect(titles.find(({ externalIds }) => externalIds.tmdb === '194')?.languagePreference).toBe(
      'original_preferred',
    );
    const series = titles.find(({ mediaType }) => mediaType === 'series');
    if (!series || !dune) throw new Error('missing');
    expect(
      database.seasons
        .listByTitle(series.id)
        .map(({ seasonNumber, monitored }) => [seasonNumber, monitored]),
    ).toEqual([
      [0, false],
      [1, true],
      [2, false],
    ]);
    const [firstEpisode] = database.episodes
      .listByTitle(series.id)
      .filter(({ seasonNumber }) => seasonNumber === 1);
    expect(database.files.listByTitle(series.id)).toMatchObject([
      { path: episodeFile, episodeIds: [firstEpisode?.id], quality: 'WEBDL-1080p' },
    ]);
    expect(database.files.listByTitle(dune.id)).toMatchObject([
      { path: duneFile, episodeIds: [], quality: 'Bluray-1080p', releaseGroup: 'EXAMPLE' },
    ]);
    expect(
      database.indexers
        .list()
        .map(({ definitionId, enabled, priority }: Indexer) => [definitionId, enabled, priority]),
    ).toEqual(
      expect.arrayContaining([
        ['thepiratebay', true, 10],
        ['yts', false, 25],
      ]),
    );
    // The files are where they were, as they were.
    const after = await stat(duneFile);
    expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);

    // A second run updates nothing and adds nothing twice.
    const again = (await send(
      'POST',
      '/api/migrate/arr/import',
      request,
    )) as Answer<ArrImportResult>;
    expect(again.body.added).toEqual({
      titles: 0,
      indexers: 0,
      qualityProfiles: 0,
      mediaFolders: 0,
      files: 0,
    });
    expect(again.body.updated).toEqual({
      titles: 0,
      indexers: 0,
      qualityProfiles: 0,
      mediaFolders: 0,
      files: 0,
    });
    expect(database.titles.list()).toHaveLength(5);

    // Across the dry run and both imports, the apps only ever got GET requests.
    const sent = apps.flatMap(({ requests }) => requests);
    expect(sent.length).toBeGreaterThan(30);
    expect(sent.filter(({ method }) => method !== 'GET')).toEqual([]);
    // And no key was stored or logged.
    const keys = request.connections.map(({ apiKey }) => apiKey);
    const kept = [lines.join('\n'), JSON.stringify(database.settings.get('general', z.unknown()))];
    for (const key of keys) for (const text of kept) expect(text).not.toContain(key);
    expect(database.indexers.list().filter(({ hasApiKey }) => hasApiKey)).toEqual([]);
  });

  it("sets a title's language preference through the language route", async () => {
    const { app, send, request, database } = await start();
    await send('POST', '/api/migrate/arr/import', request);
    const parasite = () =>
      database.titles.list().find(({ externalIds }) => externalIds.tmdb === '194');
    const cleared = await app.inject({
      method: 'PUT',
      url: `/api/language/titles/${parasite()?.id ?? ''}`,
      headers: asAdmin,
      payload: { preference: null },
    });
    expect(cleared.statusCode).toBe(204);
    expect(parasite()?.languagePreference).toBeUndefined();

    const again = (await send(
      'POST',
      '/api/migrate/arr/import',
      request,
    )) as Answer<ArrImportResult>;
    expect(again.body.updated.titles).toBe(1);
    expect(parasite()?.languagePreference).toBe('original_preferred');
  });

  it('needs a device token', async () => {
    const { app, request } = await start();
    const response = await app.inject({
      method: 'POST',
      url: '/api/migrate/arr/dry-run',
      payload: request,
    });
    expect(response.statusCode).toBe(401);
  });

  it('refuses a request that names an app twice', async () => {
    const { send, request } = await start();
    const [first] = request.connections;
    const response = await send('POST', '/api/migrate/arr/dry-run', {
      connections: [first, first],
    });
    expect(response.status).toBe(400);
  });
});
