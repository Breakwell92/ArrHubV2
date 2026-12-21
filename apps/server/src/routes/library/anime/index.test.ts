import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LanguageCodeSchema, PluginError } from '@arrhub/contracts';
import type {
  LibraryTitle,
  LibraryTitleDetail,
  MetadataChildren,
  MetadataTitle,
  Problem,
} from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureContext } from '../../../app/feature.js';
import { asAdmin, createTestApp } from '../../../testing/app.js';
import library from '../index.js';
import { refreshAnime } from './refresh.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const poster = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/extraLarge/bx154587-a.jpg';
const frieren: MetadataTitle = {
  mediaType: 'anime',
  title: 'Frieren: Beyond Journey’s End',
  originalTitle: '葬送のフリーレン',
  originalLanguage: LanguageCodeSchema.parse('ja'),
  year: 2023,
  releaseDate: '2023-09-29',
  externalIds: { anilist: '154587' },
  alternativeTitles: ['Sousou no Frieren'],
  posterUrl: poster,
  format: 'tv',
  episodeCount: 3,
};
const sequel: MetadataTitle = {
  ...frieren,
  title: 'Frieren: Beyond Journey’s End Season 2',
  year: 2026,
  releaseDate: '2099-01-16',
  externalIds: { anilist: '182255' },
  alternativeTitles: ['Sousou no Frieren 2nd Season'],
  episodeCount: 2,
  relations: [{ title: frieren.title, externalIds: { anilist: '154587' }, relation: 'prequel' }],
};
const film: MetadataTitle = {
  mediaType: 'anime',
  title: 'Your Name.',
  year: 2016,
  releaseDate: '2016-08-26',
  externalIds: { anilist: '21519' },
  alternativeTitles: ['Kimi no Na wa.'],
  format: 'movie',
  episodeCount: 1,
};
const episodes = (count: number): Extract<MetadataChildren, { kind: 'episodes' }> => ({
  kind: 'episodes',
  seasons: [{ seasonNumber: 1 }],
  episodes: Array.from({ length: count }, (_, index) => ({
    seasonNumber: 1,
    episodeNumber: index + 1,
    absoluteNumber: index + 1,
  })),
});

const start = async ({ anilist = true } = {}) => {
  const metadata = new FakeMetadataProvider({
    id: 'anilist',
    entries: [
      { title: frieren, children: episodes(3) },
      { title: sequel, children: episodes(2) },
      { title: film },
    ],
  });
  let context: FeatureContext | undefined;
  const features: Record<string, Feature> = {
    library,
    probe: (given) => {
      context = given;
    },
  };
  if (anilist) {
    features['metadata-anilist'] = (given) => {
      given.registry.metadata.register(metadata);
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
    return {
      status: response.statusCode,
      body: response.body ? response.json<unknown>() : undefined,
      text: response.body,
    };
  };
  const add = async (payload: object) => send('POST', '/api/library', payload);
  const added = async (payload: object = {}) =>
    (await add({ mediaType: 'anime', externalIds: { anilist: '154587' }, ...payload }))
      .body as LibraryTitleDetail;
  return { ...server, context, metadata, send, add, added };
};

const problem = ({ body }: { body: unknown }) => body as Problem;
const numbers = (detail: LibraryTitleDetail) =>
  detail.episodes.map((e) => [e.seasonNumber, e.episodeNumber, e.absoluteNumber]);

describe('adding an anime', () => {
  it('adds it from AniList with its episodes, linked to TVDB, preferring English', async () => {
    const { add, database } = await start();
    const response = await add({
      mediaType: 'anime',
      externalIds: { anilist: '154587', tvdb: '424536' },
      rootFolder: join(tmpdir(), 'anime'),
    });
    expect(response.status).toBe(201);
    const anime = response.body as LibraryTitleDetail;
    expect(anime).toMatchObject({
      mediaType: 'anime',
      title: 'Frieren: Beyond Journey’s End',
      externalIds: { anilist: '154587', tvdb: '424536' },
      // What "original" means for this title, from AniList.
      originalLanguage: 'ja',
      languagePreference: 'english_preferred',
      monitored: true,
      status: 'wanted',
      files: [],
    });
    expect(anime.posterUrl).toMatch(/^\/api\/images\/[\w-]+$/);
    expect(response.text).not.toContain('anilist.co');
    expect(anime.seasons.map((s) => [s.seasonNumber, s.monitored, s.episodeCount])).toEqual([
      [1, true, 3],
    ]);
    expect(numbers(anime)).toEqual([
      [1, 1, 1],
      [1, 2, 2],
      [1, 3, 3],
    ]);
    expect(database.titles.listByExternalId('anime', 'tvdb', '424536')).toHaveLength(1);
  });

  it('numbers a sequel after its prequel, as TVDB does', async () => {
    const { added } = await start();
    const anime = await added({ externalIds: { anilist: '182255', tvdb: '424536' } });
    expect(numbers(anime)).toEqual([
      [2, 1, 4],
      [2, 2, 5],
    ]);
  });

  it('gives a film one episode', async () => {
    const { added } = await start();
    expect(numbers(await added({ externalIds: { anilist: '21519' } }))).toEqual([[1, 1, 1]]);
  });

  it('keeps the language preference given, else the anime default in the settings', async () => {
    const { added, database, send } = await start();
    const own = await added({ languagePreference: 'original_preferred' });
    expect(own.languagePreference).toBe('original_preferred');
    await send('DELETE', `/api/library/${own.id}`);
    database.settings.setLanguage({
      libraryDefault: 'english_required',
      animeDefault: 'any',
      confidenceThreshold: 0.8,
    });
    expect((await added()).languagePreference).toBe('any');
  });

  it('refuses what cannot be right, what AniList does not know and what is there', async () => {
    const { add, added } = await start();
    const noId = await add({ mediaType: 'anime', externalIds: { tvdb: '424536' } });
    expect(problem(noId).errors).toEqual([
      { path: 'body.externalIds', message: 'an anime needs an AniList id' },
    ]);
    expect((await add({ mediaType: 'anime', externalIds: { anilist: '1' } })).status).toBe(404);
    await added();
    const again = await add({ mediaType: 'anime', externalIds: { anilist: '154587' } });
    expect(again.status).toBe(409);
    // A sequel may share the TVDB id.
    const shared = { anilist: '182255', tvdb: '424536' };
    expect((await add({ mediaType: 'anime', externalIds: shared })).status).toBe(201);
  });

  it('says when AniList is not set up or does not answer', async () => {
    const without = await start({ anilist: false });
    expect(
      await without.add({ mediaType: 'anime', externalIds: { anilist: '154587' } }),
    ).toMatchObject({
      status: 502,
      body: { title: 'AniList is not set up, so anime cannot be looked up' },
    });
    const { add, metadata } = await start();
    metadata.fail('getChildren', new PluginError('rate_limited', 'AniList asked to slow down'));
    expect(await add({ mediaType: 'anime', externalIds: { anilist: '154587' } })).toMatchObject({
      status: 503,
      body: { title: 'AniList asked to slow down' },
    });
  });

  it('registers the anime module', async () => {
    const { context } = await start();
    expect(context?.registry.mediaTypes.get('anime')?.id).toBe('anime');
  });
});

describe('an anime in the library', () => {
  it('is listed, and downloaded once every episode has a file', async () => {
    const { send, database, added } = await start();
    const anime = await added();
    database.files.create({
      titleId: anime.id,
      episodeIds: anime.episodes.map(({ id }) => id),
      path: join(tmpdir(), 'Frieren - 001-003.mkv'),
      sizeBytes: 1,
    });
    const list = await send('GET', '/api/library?mediaType=anime');
    expect((list.body as { items: LibraryTitle[] }).items).toMatchObject([
      { title: 'Frieren: Beyond Journey’s End', status: 'downloaded' },
    ]);
  });
});

describe('refreshing episodes', () => {
  it('adds new episodes and keeps the numbering', async () => {
    const { database, metadata, added } = await start();
    const anime = await added({ externalIds: { anilist: '182255' } });
    metadata.entries = [
      { title: frieren, children: episodes(3) },
      { title: sequel, children: episodes(3) },
    ];
    await refreshAnime(database, metadata, anime);
    expect(database.episodes.listByTitle(anime.id).map((e) => e.absoluteNumber)).toEqual([4, 5, 6]);
  });

  it('runs as a job for every anime', async () => {
    const { context, database, metadata, added } = await start();
    const anime = await added();
    metadata.entries = [{ title: frieren, children: episodes(4) }];
    context?.jobs.runNow('anime.refresh');
    await vi.waitFor(() => {
      expect(database.episodes.listByTitle(anime.id)).toHaveLength(4);
    });
  });
});
