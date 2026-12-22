import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  IndexerIdSchema,
  InfoHashSchema,
  LanguageCodeSchema,
  PluginError,
} from '@arrhub/contracts';
import type {
  LibraryTitle,
  LibraryTitleDetail,
  MetadataTitle,
  Problem,
  SearchTarget,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature } from '../../../app/feature.js';
import type { Registry } from '../../../registry/registry.js';
import { asAdmin, createTestApp } from '../../../testing/app.js';
import { createLibraryFeature } from '../index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const matrix: MetadataTitle = {
  mediaType: 'film',
  title: 'The Matrix',
  year: 1999,
  externalIds: { tmdb: '603', imdb: 'tt0133093' },
  alternativeTitles: ['Matrix'],
  posterUrl: 'https://image.tmdb.org/t/p/w500/matrix.jpg',
  backdropUrl: 'https://image.tmdb.org/t/p/w1280/matrix-back.jpg',
};
const heat: MetadataTitle = {
  mediaType: 'film',
  title: 'Heat',
  originalTitle: 'Heat',
  originalLanguage: LanguageCodeSchema.parse('en'),
  year: 1995,
  externalIds: { tmdb: '949', imdb: 'tt0113277' },
  alternativeTitles: [],
};

const start = async ({ tmdb = true, mediaRoots = [] as string[] } = {}) => {
  const metadata = new FakeMetadataProvider({ entries: [{ title: matrix }, { title: heat }] });
  let registry: Registry | undefined;
  const searches: SearchTarget[] = [];
  const features: Record<string, Feature> = {
    library: createLibraryFeature({ search: (target) => searches.push(target) }),
    probe: (context) => {
      registry = context.registry;
    },
  };
  // Registered after the library, as the real TMDB feature is.
  if (tmdb) {
    features['metadata-tmdb'] = (context) => {
      context.registry.metadata.register(metadata);
    };
  }
  const server = await createTestApp({ features, config: { mediaRoots } });
  cleanups.push(() => server.app.close());
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      body: response.body ? response.json<unknown>() : undefined,
      text: response.body,
    };
  };
  const add = async (payload: object) => send('POST', '/api/library', payload);
  return { ...server, registry, metadata, searches, send, add };
};

const problem = ({ body }: { body: unknown }) => body as Problem;

describe('adding a film', () => {
  it('searches for it at once with searchNow, and only then', async () => {
    const { add, searches } = await start();
    const heatAdded = await add({ mediaType: 'film', externalIds: { tmdb: '949' } });
    expect(heatAdded.status).toBe(201);
    expect(searches).toEqual([]);

    const added = await add({ mediaType: 'film', externalIds: { tmdb: '603' }, searchNow: true });
    expect(added.status).toBe(201);
    expect(searches).toEqual([{ titleId: (added.body as LibraryTitleDetail).id }]);
  });

  it("doesn't search for an unmonitored film, even with searchNow", async () => {
    const { add, searches } = await start();
    const added = await add({
      mediaType: 'film',
      externalIds: { tmdb: '603' },
      monitored: false,
      searchNow: true,
    });
    expect(added.status).toBe(201);
    expect(searches).toEqual([]);
  });

  it('adds it from TMDB, with images served from here', async () => {
    const { add, database } = await start();
    database.settings.setLanguage({
      libraryDefault: 'english_preferred',
      animeDefault: 'english_required',
      confidenceThreshold: 0.8,
    });
    const profile = database.qualityProfiles.create({
      name: 'HD',
      allowedQualities: ['Bluray-1080p'],
      sizeLimits: [],
      allowUpgrades: false,
    });

    const added = await add({
      mediaType: 'film',
      externalIds: { tmdb: '603' },
      qualityProfileId: profile.id,
      rootFolder: join(tmpdir(), 'films'),
    });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({
      mediaType: 'film',
      title: 'The Matrix',
      sortTitle: 'Matrix',
      year: 1999,
      externalIds: { tmdb: '603', imdb: 'tt0133093' },
      monitored: true,
      waitForMatch: false,
      qualityProfileId: profile.id,
      rootFolder: join(tmpdir(), 'films'),
      languagePreference: 'english_preferred',
      status: 'wanted',
      seasons: [],
      episodes: [],
      files: [],
    });
    const film = added.body as LibraryTitleDetail;
    expect(film.posterUrl).toMatch(/^\/api\/images\/[\w-]+$/);
    expect(film.backdropUrl).toMatch(/^\/api\/images\/[\w-]+$/);
    expect(added.text).not.toContain('tmdb.org');
    // Stored with TMDB's address, which only the image route uses.
    expect(database.titles.get(film.id)?.posterUrl).toBe(matrix.posterUrl);
  });

  it('adds by IMDb id, unmonitored, with its own language preference', async () => {
    const { add } = await start();
    const added = await add({
      mediaType: 'film',
      externalIds: { imdb: 'tt0113277' },
      monitored: false,
      languagePreference: 'original_preferred',
    });
    expect(added).toMatchObject({
      status: 201,
      body: {
        title: 'Heat',
        status: 'missing',
        originalLanguage: 'en',
        languagePreference: 'original_preferred',
      },
    });
    expect(added.body).not.toHaveProperty('rootFolder');
    expect(added.body).not.toHaveProperty('posterUrl');
  });

  it('takes the built-in library default, Any, before the settings are saved', async () => {
    const { add } = await start();
    const added = await add({ mediaType: 'film', externalIds: { tmdb: '603' } });
    expect(added.body).toMatchObject({ languagePreference: 'any' });
  });

  it('adds a film with nowhere to import it, and says so', async () => {
    const { add, send, database } = await start({ mediaRoots: [tmpdir()] });
    database.settings.set('general', {
      mediaFolders: [{ mediaType: 'series', path: join(tmpdir(), 'series') }],
    });
    const homeless = await add({ mediaType: 'film', externalIds: { tmdb: '603' } });
    expect(homeless).toMatchObject({ status: 201, body: { warning: 'no_media_folder' } });

    // Its own root folder, or a film folder in the settings, is somewhere to import it.
    const own = await add({
      mediaType: 'film',
      externalIds: { tmdb: '949' },
      rootFolder: join(tmpdir(), 'films'),
    });
    expect(own.status).toBe(201);
    expect(own.body).not.toHaveProperty('warning');
    database.settings.set('general', {
      mediaFolders: [{ mediaType: 'film', path: join(tmpdir(), 'films') }],
    });
    const { id } = homeless.body as LibraryTitleDetail;
    expect((await send('DELETE', `/api/library/${id}`)).status).toBe(204);
    const housed = await add({ mediaType: 'film', externalIds: { tmdb: '603' } });
    expect(housed.status).toBe(201);
    expect(housed.body).not.toHaveProperty('warning');
  });

  it("uses the film's default quality profile from the settings when none is given", async () => {
    const { add, database } = await start();
    const profile = (name: string) =>
      database.qualityProfiles.create({
        name,
        allowedQualities: ['Bluray-1080p'],
        sizeLimits: [],
        allowUpgrades: false,
      });
    const hd = profile('HD');
    const other = profile('Other');
    database.settings.set('general', {
      defaultQualityProfiles: { film: hd.id, series: other.id },
    });
    const matrixAdded = await add({ mediaType: 'film', externalIds: { tmdb: '603' } });
    expect(matrixAdded.body).toMatchObject({ qualityProfileId: hd.id });
    const heatAdded = await add({
      mediaType: 'film',
      externalIds: { tmdb: '949' },
      qualityProfileId: other.id,
    });
    expect(heatAdded.body).toMatchObject({ qualityProfileId: other.id });
  });

  it('adds without a profile when the default no longer exists', async () => {
    const { add, database } = await start();
    database.settings.set('general', {
      defaultQualityProfiles: { film: '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a90' },
    });
    const added = await add({ mediaType: 'film', externalIds: { tmdb: '603' } });
    expect(added.status).toBe(201);
    expect(added.body).not.toHaveProperty('qualityProfileId');
  });

  it('refuses a film already in the library, by either id', async () => {
    const { add } = await start();
    expect((await add({ mediaType: 'film', externalIds: { tmdb: '603' } })).status).toBe(201);
    for (const externalIds of [{ tmdb: '603' }, { imdb: 'tt0133093' }]) {
      const again = await add({ mediaType: 'film', externalIds });
      expect(again.status).toBe(409);
      expect(problem(again)).toMatchObject({
        type: 'urn:arrhub:problem:already-in-library',
        title: 'The Matrix is already in the library',
      });
    }
  });

  it('answers 404 for a film TMDB does not know', async () => {
    const { add } = await start();
    expect((await add({ mediaType: 'film', externalIds: { tmdb: '1' } })).status).toBe(404);
  });

  it('refuses what cannot be right', async () => {
    const { add } = await start({ mediaRoots: [join(tmpdir(), 'media')] });
    const cases = [
      [{ externalIds: { tvdb: '1' } }, 'body.externalIds: a film needs a TMDB or IMDb id'],
      [
        { externalIds: { tmdb: '603' }, qualityProfileId: '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a90' },
        'body.qualityProfileId: no such quality profile',
      ],
      [
        { externalIds: { tmdb: '603' }, rootFolder: 'films' },
        'body.rootFolder: must be an absolute path',
      ],
      [
        { externalIds: { tmdb: '603' }, rootFolder: join(tmpdir(), 'elsewhere') },
        'body.rootFolder: must be inside one of the media roots',
      ],
    ] as const;
    for (const [body, error] of cases) {
      const response = await add({ mediaType: 'film', ...body });
      expect(response.status).toBe(400);
      expect(problem(response).errors?.map(({ path, message }) => `${path}: ${message}`)).toEqual([
        error,
      ]);
    }
    const inside = await add({
      mediaType: 'film',
      externalIds: { tmdb: '603' },
      rootFolder: join(tmpdir(), 'media', 'Films'),
    });
    expect(inside.status).toBe(201);
  });

  it('keeps its own folder, which must be inside a media root', async () => {
    const media = join(tmpdir(), 'media');
    const { add, send } = await start({ mediaRoots: [media] });
    const cases = [
      [{ mediaType: 'film', folder: 'Matrix' }, 'body.folder: must be an absolute path'],
      [
        { mediaType: 'film', folder: join(tmpdir(), 'elsewhere', 'Matrix') },
        'body.folder: must be inside one of the media roots',
      ],
      [{ mediaType: 'film', folder: media }, 'body.folder: must be inside one of the media roots'],
      [
        { mediaType: 'game', externalIds: { igdb: '1535' }, folder: join(media, 'Games', 'X') },
        'body.folder: a game title has no folder of its own',
      ],
    ] as const;
    for (const [body, error] of cases) {
      const response = await add({ externalIds: { tmdb: '603' }, ...body });
      expect(response.status).toBe(400);
      expect(problem(response).errors?.map(({ path, message }) => `${path}: ${message}`)).toEqual([
        error,
      ]);
    }

    const folder = join(media, 'Films', 'Matrix');
    const added = await add({ mediaType: 'film', externalIds: { tmdb: '603' }, folder });
    expect(added).toMatchObject({ status: 201, body: { title: 'The Matrix', folder } });
    const { id } = added.body as LibraryTitleDetail;
    expect((await send('GET', `/api/library/${id}`)).body).toMatchObject({ folder });

    const moved = join(media, 'Films', 'The Matrix');
    expect(await send('PATCH', `/api/library/${id}`, { folder: moved })).toMatchObject({
      status: 200,
      body: { folder: moved },
    });
    expect(
      (await send('PATCH', `/api/library/${id}`, { folder: join(tmpdir(), 'x') })).status,
    ).toBe(400);
    const cleared = await send('PATCH', `/api/library/${id}`, { folder: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body).not.toHaveProperty('folder');
  });

  it('says when TMDB is not set up or does not answer', async () => {
    const without = await start({ tmdb: false });
    const missing = await without.add({ mediaType: 'film', externalIds: { tmdb: '603' } });
    expect(missing).toMatchObject({
      status: 503,
      body: { title: 'There is no TMDB key, so films cannot be looked up' },
    });

    const { add, metadata } = await start();
    metadata.fail('get', new PluginError('unreachable', 'TMDB did not answer in time'));
    expect(await add({ mediaType: 'film', externalIds: { tmdb: '603' } })).toMatchObject({
      status: 502,
      body: { title: 'TMDB did not answer in time' },
    });
  });

  it('leaves other media types to their own modules', async () => {
    const { add, registry } = await start();
    expect(registry?.mediaTypes.get('film')?.id).toBe('film');
    // The games module answers, and without IGDB keys it can't look the game up.
    const game = await add({ mediaType: 'game', externalIds: { igdb: '1535' } });
    expect(game.status).toBe(503);
  });
});

describe('the library', () => {
  const filled = async (mediaRoots: string[] = []) => {
    const server = await start({ mediaRoots });
    const film = async (externalIds: object, monitored = true) =>
      (await server.add({ mediaType: 'film', externalIds, monitored })).body as LibraryTitleDetail;
    const theMatrix = await film({ tmdb: '603' });
    const theHeat = await film({ tmdb: '949' }, false);
    return { ...server, theMatrix, theHeat };
  };
  const namesOf = ({ body }: { body: unknown }) =>
    (body as { items: LibraryTitle[] }).items.map(({ title }) => title);

  it('lists films with their status, filtered, sorted and paged', async () => {
    const { send, database, theMatrix } = await filled();
    database.files.create({
      titleId: theMatrix.id,
      episodeIds: [],
      path: join(tmpdir(), 'The Matrix (1999).mkv'),
      sizeBytes: 1,
    });

    const all = await send('GET', '/api/library');
    expect(all.status).toBe(200);
    // By sort title, so The Matrix comes after Heat.
    expect(namesOf(all)).toEqual(['Heat', 'The Matrix']);
    expect((all.body as { total: number }).total).toBe(2);
    expect(all.text).not.toContain('tmdb.org');

    expect(namesOf(await send('GET', '/api/library?status=downloaded'))).toEqual(['The Matrix']);
    expect(namesOf(await send('GET', '/api/library?status=missing&status=wanted'))).toEqual([
      'Heat',
    ]);
    expect(namesOf(await send('GET', '/api/library?search=matrix'))).toEqual(['The Matrix']);
    expect(namesOf(await send('GET', '/api/library?mediaType=anime'))).toEqual([]);
    expect(namesOf(await send('GET', '/api/library?sort=-year&pageSize=1'))).toEqual([
      'The Matrix',
    ]);
    expect(namesOf(await send('GET', '/api/library?sort=-year&pageSize=1&page=2'))).toEqual([
      'Heat',
    ]);
  });

  it('filters by monitoring, and by what is in the queue', async () => {
    const { send, database, theMatrix, theHeat } = await filled();
    database.titles.update(theHeat.id, { monitored: false });
    expect(namesOf(await send('GET', '/api/library?monitored=false'))).toEqual(['Heat']);
    expect(namesOf(await send('GET', '/api/library?downloading=true'))).toEqual([]);

    const releaseName = 'The.Matrix.1999.1080p';
    const infoHash = InfoHashSchema.parse('a'.repeat(40));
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
      titleId: theMatrix.id,
      releaseName,
      indexerId: IndexerIdSchema.parse('0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01'),
      downloadUrl: `magnet:?xt=urn:btih:${infoHash}`,
      infoHash,
      sizeBytes: 1,
      categories: [2000],
      attributes: {},
    });
    const grab = database.grabs.create({
      titleId: theMatrix.id,
      releaseId: release.id,
      magnetUri: `magnet:?xt=urn:btih:${infoHash}`,
      infoHash,
      status: 'grabbed',
    });
    const item = database.downloads.create({
      grabId: grab.id,
      titleId: theMatrix.id,
      releaseId: release.id,
      infoHash,
      torrentName: releaseName,
      sizeBytes: 1,
      downloadedBytes: 0,
      progress: 0,
      status: 'downloading',
    });
    expect(namesOf(await send('GET', '/api/library?downloading=true'))).toEqual(['The Matrix']);
    expect(namesOf(await send('GET', '/api/library?downloading=false'))).toEqual(['Heat']);
    database.downloads.update(item.id, { status: 'imported' });
    expect(namesOf(await send('GET', '/api/library?downloading=true'))).toEqual([]);
  });

  it('gets a film with its files', async () => {
    const { send, database, theMatrix } = await filled();
    const file = database.files.create({
      titleId: theMatrix.id,
      episodeIds: [],
      path: join(tmpdir(), 'The Matrix (1999).mkv'),
      sizeBytes: 1,
    });
    expect(await send('GET', `/api/library/${theMatrix.id}`)).toMatchObject({
      status: 200,
      body: { title: 'The Matrix', status: 'downloaded', files: [file] },
    });
    const unknown = '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a90';
    expect((await send('GET', `/api/library/${unknown}`)).status).toBe(404);
  });

  it('changes monitoring and the quality profile', async () => {
    const { send, database, theMatrix } = await filled();
    const profile = database.qualityProfiles.create({
      name: 'HD',
      allowedQualities: ['Bluray-1080p'],
      sizeLimits: [],
      allowUpgrades: false,
    });
    const changed = await send('PATCH', `/api/library/${theMatrix.id}`, {
      monitored: false,
      qualityProfileId: profile.id,
    });
    expect(changed).toMatchObject({
      status: 200,
      body: { monitored: false, status: 'missing', qualityProfileId: profile.id, year: 1999 },
    });
    const wrong = await send('PATCH', `/api/library/${theMatrix.id}`, {
      qualityProfileId: '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a90',
    });
    expect(wrong.status).toBe(400);
    const unknown = '6f1d3c8e-2b4a-4c1e-9a7d-0e5b8f2c1a90';
    expect((await send('PATCH', `/api/library/${unknown}`, { monitored: true })).status).toBe(404);
  });

  it('removes a film, and its files when asked', async () => {
    const { send, database, theMatrix, theHeat } = await filled([tmpdir()]);
    const root = await mkdtemp(join(tmpdir(), 'arrhub-films-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const folder = join(root, 'The Matrix (1999)');
    await mkdir(folder);
    const path = join(folder, 'The Matrix (1999) Bluray-1080p.mkv');
    await writeFile(path, 'film');
    database.titles.update(theMatrix.id, { rootFolder: root });
    database.files.create({ titleId: theMatrix.id, episodeIds: [], path, sizeBytes: 4 });

    expect((await send('DELETE', `/api/library/${theMatrix.id}?deleteFiles=true`)).status).toBe(
      204,
    );
    expect(existsSync(path)).toBe(false);
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(root)).toBe(true);
    expect(database.titles.get(theMatrix.id)).toBeUndefined();
    expect((await send('DELETE', `/api/library/${theMatrix.id}`)).status).toBe(404);

    expect((await send('DELETE', `/api/library/${theHeat.id}`)).status).toBe(204);
  });

  it('never deletes a file outside the media roots', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'arrhub-outside-'));
    cleanups.push(() => rm(outside, { recursive: true, force: true }));
    const { send, database, theMatrix } = await filled([join(tmpdir(), 'arrhub-media-roots')]);
    const path = join(outside, 'precious.mkv');
    await writeFile(path, 'keep me');
    database.files.create({ titleId: theMatrix.id, episodeIds: [], path, sizeBytes: 7 });

    expect((await send('DELETE', `/api/library/${theMatrix.id}?deleteFiles=true`)).status).toBe(
      204,
    );
    expect(existsSync(path)).toBe(true);
    expect(database.titles.get(theMatrix.id)).toBeUndefined();
  });
});
