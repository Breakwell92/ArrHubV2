import type { ArrImportPreview, ArrImportRequest } from '@arrhub/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { dryRun, runImport } from './index.js';
import {
  createMemoryTarget,
  type FakeArr,
  type MemoryTargetSeed,
  startFakeArr,
} from './testing/index.js';

const fakes: FakeArr[] = [];
afterEach(async () => {
  for (const fake of fakes.splice(0)) await fake.close();
});

const duneFile = '/data/media/movies/Dune Part Two (2024)/Dune Part Two (2024).mkv';
const firstEpisode = '/data/media/tv/Severance/Season 01/Severance - S01E01.mkv';

const seed = (): MemoryTargetSeed => ({
  definitions: [
    { id: 'thepiratebay', name: 'The Pirate Bay', links: ['https://thepiratebay.org/'] },
    { id: 'yts', name: 'YTS', links: ['https://yts.pw/'] },
  ],
  indexers: [
    {
      id: 'b6f0c3a2-6a8e-4d55-9a54-0c1b8b3b1a01' as never,
      name: 'YTS',
      kind: 'definition',
      definitionId: 'yts',
      baseUrl: 'https://yts.pw/',
      hasApiKey: false,
      enabled: true,
      priority: 25,
      minSeeders: 1,
      useFlareSolverr: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ],
  onDisk: [duneFile, firstEpisode],
  episodes: (ids) => (ids.tvdb === '371980' ? { 0: 1, 1: 2, 2: 1 } : {}),
});

const start = async () => {
  const started = await Promise.all(
    (['radarr', 'sonarr', 'prowlarr'] as const).map(async (app) => startFakeArr(app)),
  );
  fakes.push(...started);
  const request: ArrImportRequest = {
    connections: started.map(({ connection }) => connection),
    recordFiles: true,
  };
  return { fakes: started, request };
};

const byName = <T extends { name: string }>(items: readonly T[], name: string) =>
  items.find((item) => item.name === name);
const todo = (preview: ArrImportPreview) =>
  [preview.titles, preview.indexers, preview.qualityProfiles, preview.mediaFolders, preview.files]
    .flat()
    .filter(({ action }) => action !== 'skip');

describe('a dry run', () => {
  it('says what would be imported, and what is skipped and why', async () => {
    const { request } = await start();
    const memory = createMemoryTarget(seed());
    const preview = await dryRun(request, memory.target);

    expect(preview.sources).toEqual([
      { app: 'radarr', ok: true, message: 'Radarr 5.14.0.9383, 5 films' },
      { app: 'sonarr', ok: true, message: 'Sonarr 4.0.11.2680, 2 series' },
      { app: 'prowlarr', ok: true, message: 'Prowlarr 1.28.2.4885, 5 indexers' },
    ]);
    expect(preview.mediaFolders).toEqual([
      { name: '/data/media/movies', action: 'add', mediaType: 'film' },
      { name: '/data/media/tv', action: 'add', mediaType: 'series' },
    ]);
    expect(preview.qualityProfiles.map(({ name, action }) => `${action} ${name}`)).toEqual([
      'skip HD-1080p [French]',
      'skip HD-1080p [English]',
      'add HD-1080p → Films HD-1080p',
      'add Ultra-HD → Films Ultra-HD',
      'skip Anything',
      'add HD-1080p → Series HD-1080p',
    ]);
    expect(preview.indexers).toEqual([
      { name: 'The Pirate Bay', action: 'add' },
      {
        name: '1337x',
        action: 'skip',
        reason: 'ArrHub has no definition for it, and won’t search through Prowlarr',
      },
      {
        name: 'ExamplePrivate',
        action: 'skip',
        reason: 'Private: add it by hand with your own account',
      },
      { name: 'Example Usenet', action: 'skip', reason: 'ArrHub only searches torrent indexers' },
      { name: 'YTS', action: 'update', reason: 'Takes on whether it is on, and its priority' },
    ]);
    expect(byName(preview.titles, 'Amélie')).toMatchObject({
      action: 'add',
      year: 2001,
      languagePreference: 'original_preferred',
    });
    expect(byName(preview.titles, 'Arrival')).toMatchObject({
      action: 'add',
      languagePreference: 'english_required',
    });
    expect(byName(preview.titles, 'Parasite')).toMatchObject({
      action: 'add',
      reason: "ArrHub can't ask for French audio, so it keeps the default language",
    });
    expect(byName(preview.titles, 'Home Video')).toMatchObject({
      action: 'skip',
      reason: 'It has no TMDB, TVDB or IMDb id',
    });
    expect(byName(preview.titles, 'Frieren: Beyond Journey’s End')).toMatchObject({
      action: 'skip',
      mediaType: 'anime',
    });
    expect(preview.files).toEqual([
      { name: 'Dune: Part Two', action: 'add', reason: '1 file as already downloaded' },
      {
        name: 'Severance',
        action: 'add',
        reason: '1 file as already downloaded; 1 file not found on this server',
      },
    ]);
    // Nothing changed.
    expect(memory.titles).toHaveLength(0);
    expect(memory.mediaFolders).toHaveLength(0);
  });

  it('reads the apps it can, and says why not for the others', async () => {
    const { request } = await start();
    const [radarr, sonarr] = request.connections;
    if (!radarr || !sonarr) throw new Error('missing');
    const preview = await dryRun(
      {
        connections: [
          { ...radarr, apiKey: 'wrong-key' },
          { ...sonarr, app: 'prowlarr' },
          { app: 'sonarr', baseUrl: 'http://127.0.0.1:1', apiKey: 'key' },
        ],
      },
      createMemoryTarget(seed()).target,
      { timeoutMs: 2000 },
    );
    expect(preview.sources).toEqual([
      { app: 'radarr', ok: false, message: 'The API key was refused' },
      { app: 'prowlarr', ok: false, message: 'Not found there. Is the address right?' },
      { app: 'sonarr', ok: false, message: 'Could not reach 127.0.0.1:1' },
    ]);
    expect(todo(preview)).toEqual([]);
  });

  it('skips titles it cannot look up without a TMDB key', async () => {
    const { request } = await start();
    const preview = await dryRun(request, createMemoryTarget({ ...seed(), canLookUp: {} }).target);
    expect(byName(preview.titles, 'Dune: Part Two')).toMatchObject({
      action: 'skip',
      reason: 'ArrHub needs a TMDB key to add it',
    });
  });

  it('maps folders to where this server sees them', async () => {
    const { request } = await start();
    const memory = createMemoryTarget({
      ...seed(),
      onDisk: ['/srv/films/Dune Part Two (2024)/Dune Part Two (2024).mkv'],
    });
    const preview = await dryRun(
      { ...request, folderMappings: [{ from: '/data/media/movies', to: '/srv/films' }] },
      memory.target,
    );
    expect(preview.mediaFolders[0]).toEqual({
      name: '/srv/films',
      action: 'add',
      reason: '/data/media/movies in the app',
      mediaType: 'film',
    });
    expect(byName(preview.files, 'Dune: Part Two')?.action).toBe('add');
  });
});

describe('an import', () => {
  it('imports what the dry run showed, sending only GET requests', async () => {
    const { fakes: apps, request } = await start();
    const memory = createMemoryTarget(seed());
    const preview = await dryRun(request, memory.target);
    const result = await runImport(request, memory.target);

    expect(result).toEqual({
      added: { titles: 5, indexers: 1, qualityProfiles: 3, mediaFolders: 2, files: 2 },
      updated: { titles: 0, indexers: 1, qualityProfiles: 0, mediaFolders: 0, files: 0 },
      failed: [],
    });
    expect(todo(preview)).toHaveLength(14);

    const hd = byName(memory.qualityProfiles, 'Films HD-1080p');
    const film = (tmdb: string) =>
      memory.titles.find(({ externalIds }) => externalIds.tmdb === tmdb);
    expect(film('693134')).toMatchObject({
      monitored: true,
      qualityProfileId: hd?.id,
      rootFolder: '/data/media/movies',
      folder: '/data/media/movies/Dune Part Two (2024)',
    });
    expect(film('194')).toMatchObject({
      qualityProfileId: hd?.id,
      languagePreference: 'original_preferred',
    });
    expect(film('329865')).toMatchObject({
      monitored: false,
      languagePreference: 'english_required',
    });
    expect(film('496243')?.languagePreference).toBeUndefined();

    const severance = memory.titles.find(({ externalIds }) => externalIds.tvdb === '371980');
    expect(severance?.externalIds).toEqual({ tmdb: '95396', tvdb: '371980', imdb: 'tt11280740' });
    // New episodes keep going in the folder Sonarr has.
    expect(severance?.folder).toBe('/data/media/tv/Severance');
    expect(memory.seasons.map(({ seasonNumber, monitored }) => [seasonNumber, monitored])).toEqual([
      [0, false],
      [1, true],
      [2, false],
    ]);
    const [first] = memory.episodes.filter((episode) => episode.seasonNumber === 1);
    expect(
      memory.files.map(({ path, episodeIds, quality }) => ({ path, episodeIds, quality })),
    ).toEqual([
      { path: duneFile, episodeIds: [], quality: 'Bluray-1080p' },
      { path: firstEpisode, episodeIds: [first?.id], quality: 'WEBDL-1080p' },
    ]);
    expect(
      memory.indexers.map(({ name, enabled, priority, minSeeders }) => [
        name,
        enabled,
        priority,
        minSeeders,
      ]),
    ).toEqual([
      ['YTS', false, 25, 1],
      ['The Pirate Bay', true, 10, 3],
    ]);

    // Running it again changes nothing and adds nothing twice.
    const again = await dryRun(request, memory.target);
    expect(todo(again)).toEqual([]);
    const rerun = await runImport(request, memory.target);
    expect(rerun.added).toEqual({
      titles: 0,
      indexers: 0,
      qualityProfiles: 0,
      mediaFolders: 0,
      files: 0,
    });
    expect(memory.titles).toHaveLength(5);

    const sent = apps.flatMap(({ requests }) => requests);
    expect(sent.length).toBeGreaterThan(20);
    expect(sent.filter(({ method }) => method !== 'GET')).toEqual([]);
    for (const { url } of sent) expect(url).not.toMatch(/key/i);
  });

  it('fills in the folder of a title that has none, and keeps one it has', async () => {
    const { request } = await start();
    const memory = createMemoryTarget(seed());
    await runImport(request, memory.target);
    const dune = memory.titles.find(({ externalIds }) => externalIds.tmdb === '693134');
    const severance = memory.titles.find(({ externalIds }) => externalIds.tvdb === '371980');
    if (!dune || !severance) throw new Error('missing');
    delete dune.folder;
    severance.folder = '/data/media/tv/Severance (2022)';

    const preview = await dryRun(request, memory.target);
    expect(todo(preview).map(({ name, reason }) => `${name}: ${reason ?? ''}`)).toEqual([
      'Dune: Part Two: Already in the library: updates its folder',
    ]);
    await runImport(request, memory.target);
    expect(dune.folder).toBe('/data/media/movies/Dune Part Two (2024)');
    expect(severance.folder).toBe('/data/media/tv/Severance (2022)');
  });

  it('keeps no folder outside the media roots', async () => {
    const { request } = await start();
    const memory = createMemoryTarget({ ...seed(), configuredRoots: ['/data/media/movies'] });
    await runImport(request, memory.target);
    const severance = memory.titles.find(({ externalIds }) => externalIds.tvdb === '371980');
    const dune = memory.titles.find(({ externalIds }) => externalIds.tmdb === '693134');
    expect(severance).toBeDefined();
    expect(severance?.folder).toBeUndefined();
    expect(dune?.folder).toBe('/data/media/movies/Dune Part Two (2024)');
  });

  it('updates titles that changed in the apps since', async () => {
    const { request } = await start();
    const memory = createMemoryTarget(seed());
    await runImport(request, memory.target);
    const dune = memory.titles.find(({ externalIds }) => externalIds.tmdb === '693134');
    if (!dune) throw new Error('missing');
    dune.monitored = false;
    const season = memory.seasons.find(({ seasonNumber }) => seasonNumber === 2);
    if (season) season.monitored = true;

    const preview = await dryRun(request, memory.target);
    expect(todo(preview).map(({ name, reason }) => `${name}: ${reason ?? ''}`)).toEqual([
      'Dune: Part Two: Already in the library: updates its monitoring',
      'Severance: Already in the library: updates its season monitoring',
    ]);
    const result = await runImport(request, memory.target);
    expect(result.updated.titles).toBe(2);
    expect(dune.monitored).toBe(true);
    expect(season?.monitored).toBe(false);
  });
});
