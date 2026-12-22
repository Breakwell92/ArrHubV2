import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type {
  GameCategoryIndexer,
  GameCategoryMap,
  IndexerCapabilities,
  LibraryTitle,
  LibraryTitleDetail,
  MetadataTitle,
  Problem,
} from '@arrhub/contracts';
import { PluginError } from '@arrhub/contracts';
import { FakeIndexerProvider, FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it } from 'vitest';
import type { Feature } from '../../../app/feature.js';
import type { Registry } from '../../../registry/registry.js';
import { asAdmin, createTestApp } from '../../../testing/app.js';
import { createLibraryFeature } from '../index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// Made-up games.
const starfall: MetadataTitle = {
  mediaType: 'game',
  title: 'Starfall Odyssey',
  year: 2019,
  overview: 'From IGDB, for showing only.',
  externalIds: { igdb: '1942' },
  alternativeTitles: [],
};
const moonrise: MetadataTitle = {
  mediaType: 'game',
  title: 'Moonrise Saga',
  year: 2021,
  externalIds: { igdb: '77' },
  alternativeTitles: [],
};

const capabilities: IndexerCapabilities = {
  categories: [
    { id: 2000, name: 'Movies', mediaTypes: ['film'], platforms: [] },
    { id: 1000, name: 'Console', mediaTypes: ['game'], platforms: ['switch', 'ps4'] },
    { id: 4050, name: 'PC/Games', mediaTypes: ['game'], platforms: ['windows'] },
  ],
  filmIds: [],
  episodeIds: [],
};

const start = async ({ igdb = true } = {}) => {
  const metadata = new FakeMetadataProvider({
    id: 'igdb',
    entries: [
      {
        title: starfall,
        platforms: [
          { providerId: '130', platform: 'switch' },
          { providerId: '48', platform: 'ps4' },
        ],
      },
      { title: moonrise, platforms: [{ providerId: '6', platform: 'windows' }] },
    ],
  });
  let registry: Registry | undefined;
  const features: Record<string, Feature> = {
    library: createLibraryFeature({ search: () => undefined }),
    probe: (context) => {
      registry = context.registry;
    },
  };
  if (igdb) {
    features['metadata-igdb'] = (context) => {
      context.registry.metadata.register(metadata);
    };
  }
  const server = await createTestApp({ features });
  cleanups.push(() => server.app.close());
  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  return { ...server, registry, metadata, send };
};

const problem = ({ body }: { body: unknown }) => body as Problem;

describe('adding a game', () => {
  it('adds it from IGDB with the platforms chosen', async () => {
    const { send } = await start();
    const added = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { igdb: '1942' },
      platforms: ['switch', 'windows'],
      rootFolder: join(tmpdir(), 'games'),
    });
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({
      mediaType: 'game',
      title: 'Starfall Odyssey',
      year: 2019,
      externalIds: { igdb: '1942' },
      languagePreference: 'any',
      status: 'wanted',
      platforms: [
        { platform: 'switch', monitored: true, status: 'wanted' },
        { platform: 'windows', monitored: true, status: 'wanted' },
      ],
    });
  });

  it('takes the library default language preference, or the one given', async () => {
    const { send, database } = await start();
    database.settings.setLanguage({
      libraryDefault: 'english_required',
      animeDefault: 'english_preferred',
      confidenceThreshold: 0.8,
    });
    const added = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { igdb: '77' },
    });
    expect(added.body).toMatchObject({ languagePreference: 'english_required' });

    const own = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { igdb: '1942' },
      platforms: ['switch'],
      languagePreference: 'any',
    });
    expect(own.body).toMatchObject({ languagePreference: 'any' });
  });

  it('wants the one platform a game is on when none is chosen', async () => {
    const { send } = await start();
    const added = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { igdb: '77' },
    });
    expect((added.body as LibraryTitleDetail).platforms).toEqual([
      { platform: 'windows', monitored: true, status: 'wanted' },
    ]);
  });

  it('asks for platforms when the game is on several', async () => {
    const { send, database } = await start();
    const added = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { igdb: '1942' },
    });
    expect(added.status).toBe(400);
    expect(problem(added).errors).toEqual([
      { path: 'body.platforms', message: 'choose the platforms to want this game on' },
    ]);
    expect(database.titles.list()).toEqual([]);
  });

  it('refuses one without an IGDB id, one already added, and one IGDB does not know', async () => {
    const { send } = await start();
    const noId = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { tmdb: '1' },
      platforms: ['switch'],
    });
    expect(noId.status).toBe(400);
    const body = { mediaType: 'game', externalIds: { igdb: '1942' }, platforms: ['switch'] };
    expect((await send('POST', '/api/library', body)).status).toBe(201);
    expect((await send('POST', '/api/library', body)).status).toBe(409);
    const unknown = { ...body, externalIds: { igdb: '5' } };
    expect((await send('POST', '/api/library', unknown)).status).toBe(404);
  });

  it('says when there is no IGDB to look games up', async () => {
    const { send } = await start({ igdb: false });
    const added = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { igdb: '1942' },
      platforms: ['switch'],
    });
    expect(added.status).toBe(503);
  });

  it('refuses the same platform twice', async () => {
    const { send } = await start();
    const added = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { igdb: '1942' },
      platforms: ['switch', 'switch'],
    });
    expect(added.status).toBe(400);
  });
});

describe("what a game keeps of IGDB's", () => {
  const add = async (send: Awaited<ReturnType<typeof start>>['send'], igdb: string) =>
    (
      await send('POST', '/api/library', {
        mediaType: 'game',
        externalIds: { igdb },
        platforms: ['windows'],
      })
    ).body as LibraryTitleDetail;

  it('stores only the IGDB id, and nothing IGDB says', async () => {
    const { send, database } = await start();
    const game = await add(send, '1942');
    const stored = database.titles.get(game.id);
    expect(stored).toMatchObject({ title: 'IGDB game 1942', externalIds: { igdb: '1942' } });
    for (const key of ['year', 'overview', 'sortTitle', 'posterUrl', 'releaseDate'] as const) {
      expect(stored).not.toHaveProperty(key);
    }
    expect(stored?.alternativeTitles).toEqual([]);
    expect(JSON.stringify(stored)).not.toMatch(/Starfall|From IGDB|2019/);
  });

  it('shows the name, year and summary from IGDB in the list and the title page', async () => {
    const { send, metadata } = await start();
    const starfallId = (await add(send, '1942')).id;
    await add(send, '77');
    // As if IGDB's day-long cache had expired: they are asked for again, all at once.
    metadata.forget();
    const calls = metadata.calls.length;
    const list = await send('GET', '/api/library?mediaType=game&sort=title');
    expect(
      (list.body as { items: LibraryTitle[] }).items.map(({ title, year }) => [title, year]),
    ).toEqual([
      ['Moonrise Saga', 2021],
      ['Starfall Odyssey', 2019],
    ]);
    expect(metadata.calls.slice(calls).map(({ method }) => method)).toEqual(['getMany']);

    const found = await send('GET', '/api/library?mediaType=game&search=moonrise');
    expect((found.body as { items: LibraryTitle[] }).items.map(({ title }) => title)).toEqual([
      'Moonrise Saga',
    ]);

    metadata.forget();
    const detail = await send('GET', `/api/library/${starfallId}`);
    expect(detail.body).toMatchObject({
      title: 'Starfall Odyssey',
      year: 2019,
      overview: 'From IGDB, for showing only.',
    });
  });

  it('shows the placeholder name, not an error, when IGDB cannot be reached', async () => {
    const { send, metadata } = await start();
    const game = await add(send, '1942');
    metadata.forget();
    metadata.fail('getMany', new PluginError('unreachable', 'IGDB could not be reached'));
    const list = await send('GET', '/api/library?mediaType=game');
    expect(list.status).toBe(200);
    expect((list.body as { items: LibraryTitle[] }).items.map(({ title }) => title)).toEqual([
      'IGDB game 1942',
    ]);
    expect((await send('GET', `/api/library/${game.id}`)).body).toMatchObject({
      title: 'IGDB game 1942',
    });
  });
});

describe("a game's platforms", () => {
  it('are downloaded once each has a file, by its release or its folder', async () => {
    const { send, database } = await start();
    const added = await send('POST', '/api/library', {
      mediaType: 'game',
      externalIds: { igdb: '1942' },
      platforms: ['switch', 'ps4', 'windows'],
    });
    const game = added.body as LibraryTitleDetail;
    const release = database.releases.record({
      parsed: {
        rawTitle: 'Starfall.Odyssey.NSW-GRP',
        title: 'Starfall Odyssey',
        alternativeTitles: [],
        seasons: [],
        episodes: [],
        absoluteEpisodes: [],
        complete: false,
        audioLanguages: [],
        subtitleLanguages: [],
        languageTokens: [],
        platform: 'switch',
        proper: false,
        repack: false,
      },
      releaseName: 'Starfall.Odyssey.NSW-GRP',
      indexerId: '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a01' as never,
      downloadUrl: 'https://indexer.example/1.torrent',
      sizeBytes: 1,
      categories: [],
      attributes: {},
    });
    database.files.create({
      titleId: game.id,
      episodeIds: [],
      path: '/games/Nintendo Switch/Starfall Odyssey (2019)/x.nsp',
      sizeBytes: 1,
      releaseId: release.id,
    });
    database.files.create({
      titleId: game.id,
      episodeIds: [],
      path: '/games/PlayStation 4/Starfall Odyssey (2019)/x.pkg',
      sizeBytes: 1,
    });
    const detail = await send('GET', `/api/library/${game.id}`);
    expect((detail.body as LibraryTitleDetail).platforms).toEqual([
      { platform: 'switch', monitored: true, status: 'downloaded' },
      { platform: 'ps4', monitored: true, status: 'downloaded' },
      { platform: 'windows', monitored: true, status: 'wanted' },
    ]);
    expect((detail.body as LibraryTitleDetail).status).toBe('wanted');

    const changed = await send('PUT', `/api/library/${game.id}/platforms`, {
      platforms: [{ platform: 'switch' }, { platform: 'windows', monitored: false }],
    });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({
      status: 'downloaded',
      platforms: [
        { platform: 'switch', monitored: true, status: 'downloaded' },
        { platform: 'windows', monitored: false, status: 'missing' },
      ],
    });
    const list = await send('GET', '/api/library?mediaType=game');
    expect((list.body as { items: LibraryTitle[] }).items.map(({ status }) => status)).toEqual([
      'downloaded',
    ]);
  });

  it('belong to games only', async () => {
    const { send, database } = await start();
    const film = database.titles.create({
      mediaType: 'film',
      title: 'Heat',
      externalIds: { tmdb: '949' },
      alternativeTitles: [],
      monitored: true,
      waitForMatch: false,
    });
    const body = { platforms: [{ platform: 'switch' }] };
    expect((await send('PUT', `/api/library/${film.id}/platforms`, body)).status).toBe(400);
    const missing = '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a99';
    expect((await send('PUT', `/api/library/${missing}/platforms`, body)).status).toBe(404);
  });
});

describe('the game category map', () => {
  const withIndexer = async () => {
    const started = await start();
    const indexer = started.database.indexers.create({
      name: 'Made-up tracker',
      kind: 'torznab',
      baseUrl: 'https://indexer.example/api',
      enabled: true,
      priority: 10,
      minSeeders: 1,
      useFlareSolverr: false,
      apiKey: '',
    });
    started.database.indexers.create({
      name: 'Turned off',
      kind: 'torznab',
      baseUrl: 'https://other.example/api',
      enabled: false,
      priority: 10,
      minSeeders: 1,
      useFlareSolverr: false,
      apiKey: '',
    });
    started.registry?.indexers.register(
      new FakeIndexerProvider({ indexerId: indexer.id, capabilities }),
    );
    return { ...started, indexer };
  };

  it("lists the platforms and each indexer's game categories", async () => {
    const { send, indexer } = await withIndexer();
    const map = (await send('GET', '/api/library/games/categories')).body as GameCategoryMap;
    expect(map.platforms.find(({ platform }) => platform === 'switch')).toEqual({
      platform: 'switch',
      name: 'Nintendo Switch',
      folder: 'Nintendo Switch',
      family: 'nintendo',
    });
    expect(map.indexers).toEqual([
      {
        indexerId: indexer.id,
        name: 'Made-up tracker',
        categories: [
          {
            id: 1000,
            name: 'Console',
            defaultPlatforms: ['switch', 'ps4'],
            platforms: ['switch', 'ps4'],
            changed: false,
          },
          {
            id: 4050,
            name: 'PC/Games',
            defaultPlatforms: ['windows'],
            platforms: ['windows'],
            changed: false,
          },
        ],
      },
      expect.objectContaining({
        name: 'Turned off',
        categories: [],
        error: expect.any(String) as unknown,
      }),
    ]);
  });

  it('changes and puts back the platforms of a category', async () => {
    const { send, indexer, database } = await withIndexer();
    const url = `/api/library/games/categories/${indexer.id}`;
    const changed = await send('PUT', url, { categories: [{ id: 1000, platforms: ['switch'] }] });
    expect(changed.status).toBe(200);
    expect((changed.body as GameCategoryIndexer).categories[0]).toEqual({
      id: 1000,
      name: 'Console',
      defaultPlatforms: ['switch', 'ps4'],
      platforms: ['switch'],
      changed: true,
    });
    expect(database.gameCategories.get(indexer.id)).toEqual(new Map([[1000, ['switch']]]));

    const back = await send('PUT', url, { categories: [{ id: 1000, platforms: null }] });
    expect((back.body as GameCategoryIndexer).categories[0]?.changed).toBe(false);
  });

  it('refuses a category the indexer has no game category for, and an unknown indexer', async () => {
    const { send, indexer } = await withIndexer();
    const url = `/api/library/games/categories/${indexer.id}`;
    const film = await send('PUT', url, { categories: [{ id: 2000, platforms: ['switch'] }] });
    expect(film.status).toBe(400);
    const missing = '0b5c3a52-8d0c-4c4e-9f0e-3c6d3f2b1a99';
    const none = await send('PUT', `/api/library/games/categories/${missing}`, { categories: [] });
    expect(none.status).toBe(404);
  });
});
