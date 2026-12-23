import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  EpisodeSchema,
  InfoHashSchema,
  ParsedReleaseSchema,
  ReleaseIdSchema,
  TitleSchema,
} from '../domain/index.js';
import {
  canDescribeGames,
  canReadCache,
  canDescribeMusic,
  IndexerResultSchema,
  MetadataAlbumSchema,
  MetadataGameSchema,
  MetadataTitleSchema,
  MetadataTrackMatchSchema,
  PluginError,
  type AddTorrentRequest,
  type LanguageStageContext,
} from '../plugins/index.js';
import {
  createFakeMediaTypeModule,
  FakeAiClient,
  FakeDownloadClient,
  FakeIndexerProvider,
  FakeLanguageStage,
  FakeMetadataProvider,
  FakeReleaseParser,
} from './index.js';

const hash = InfoHashSchema.parse('dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c');
const magnetUri = `magnet:?xt=urn:btih:${hash}&dn=Show`;
const now = '2026-01-02T03:04:05Z';

const film = TitleSchema.parse({
  id: '123e4567-e89b-12d3-a456-426614174001',
  mediaType: 'film',
  title: 'Arrival',
  year: 2016,
  externalIds: { tmdb: '329865' },
  alternativeTitles: [],
  monitored: true,
  waitForMatch: false,
  createdAt: now,
  updatedAt: now,
});

describe('every fake', () => {
  it('records calls, fails on demand and recovers', async () => {
    const indexer = new FakeIndexerProvider();
    const error = new PluginError('rate_limited', 'slow down', { retryAfterSeconds: 30 });
    indexer.fail('test', error);
    await expect(indexer.test()).rejects.toBe(error);
    expect(error).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 30 });
    expect(await indexer.fetchTorrent(magnetUri)).toEqual({ kind: 'magnet', magnetUri });
    indexer.recover('test');
    await expect(indexer.test()).resolves.toBeUndefined();
    expect(indexer.calls).toEqual([
      { method: 'test', args: [] },
      { method: 'fetchTorrent', args: [magnetUri] },
      { method: 'test', args: [] },
    ]);
  });

  it('rejects with the reason of an aborted signal', async () => {
    const signal = AbortSignal.abort(new Error('stopped'));
    await expect(new FakeDownloadClient().test({ signal })).rejects.toThrow('stopped');
    await expect(new FakeAiClient().getStatus({ signal })).rejects.toThrow('stopped');
  });
});

describe('FakeReleaseParser', () => {
  it('returns what it was given, and a valid release for anything else', () => {
    const parser = new FakeReleaseParser({ 'Show.S01E02': { title: 'Show', seasons: [1] } });
    expect(parser.parse('Show.S01E02')).toMatchObject({ title: 'Show', seasons: [1] });
    const unknown = parser.parse('Other');
    expect(ParsedReleaseSchema.parse(unknown)).toEqual(unknown);
    expect(unknown.title).toBeUndefined();
  });
});

describe('FakeMetadataProvider', () => {
  const title = MetadataTitleSchema.parse({
    mediaType: 'anime',
    title: "Frieren: Beyond Journey's End",
    alternativeTitles: ['Sousou no Frieren'],
    year: 2023,
    externalIds: { anilist: '154587' },
  });
  const children = { kind: 'episodes' as const, seasons: [], episodes: [] };
  const rows = [{ kind: 'trending' as const, titles: [title] }];
  const provider = new FakeMetadataProvider({
    id: 'anilist',
    entries: [{ title, children }],
    rows,
  });

  it('searches every name within a media type and year', async () => {
    expect(await provider.search({ mediaType: 'anime', text: 'sousou' })).toEqual([title]);
    expect(await provider.search({ mediaType: 'film', text: 'sousou' })).toEqual([]);
    expect(await provider.search({ mediaType: 'anime', text: 'sousou', year: 1999 })).toEqual([]);
  });

  it('finds a title and its children by reference', async () => {
    const ref = { mediaType: 'anime', source: 'anilist', id: '154587' } as const;
    expect(await provider.get(ref)).toEqual(title);
    expect(await provider.getChildren(ref)).toEqual(children);
    expect(await provider.get({ ...ref, source: 'tvdb' })).toBeUndefined();
    expect(await provider.get({ ...ref, mediaType: 'film' })).toBeUndefined();
  });

  it('keeps Discover rows to one media type', async () => {
    expect(await provider.discover({ mediaType: 'anime', library: [] })).toEqual(rows);
    expect(await provider.discover({ mediaType: 'film', library: [] })).toEqual([]);
  });
});

describe('FakeMetadataProvider for games', () => {
  const title = MetadataTitleSchema.parse({
    mediaType: 'game',
    title: 'The Witcher 3: Wild Hunt',
    alternativeTitles: [],
    year: 2015,
    externalIds: { igdb: '1942' },
  });
  const switchPlatform = {
    providerId: '130',
    platform: 'switch',
    name: 'Nintendo Switch',
  } as const;
  const releaseDates = [
    {
      platform: switchPlatform,
      region: 'europe',
      precision: 'day',
      date: '2019-10-15',
      year: 2019,
      month: 10,
    },
    { platform: switchPlatform, region: 'japan', precision: 'quarter', year: 2019, quarter: 4 },
  ] as const;
  const ref = { mediaType: 'game', source: 'igdb', id: '1942' } as const;

  it('gives a seeded game with its platforms and release dates', async () => {
    const provider = new FakeMetadataProvider({
      id: 'igdb',
      entries: [{ title, platforms: [switchPlatform], releaseDates: [...releaseDates] }],
    });
    expect(canDescribeGames(provider)).toBe(true);
    const game = await provider.game(ref);
    expect(MetadataGameSchema.parse(game)).toEqual(game);
    expect(game).toEqual({ title, platforms: [switchPlatform], releaseDates });
    expect(provider.calls).toContainEqual({ method: 'game', args: [ref] });
  });

  it('gives empty lists when none are seeded, and nothing for another media type', async () => {
    const film = MetadataTitleSchema.parse({
      mediaType: 'film',
      title: 'Arrival',
      alternativeTitles: [],
      externalIds: { igdb: '1942' },
    });
    const provider = new FakeMetadataProvider({
      id: 'igdb',
      entries: [{ title }, { title: film }],
    });
    expect(await provider.game(ref)).toEqual({ title, platforms: [], releaseDates: [] });
    expect(await provider.game({ ...ref, mediaType: 'film' })).toBeUndefined();
    expect(await provider.game({ ...ref, id: '1' })).toBeUndefined();
  });

  it('gives many at once, and caches what it gave until forget', async () => {
    const provider = new FakeMetadataProvider({ id: 'igdb', entries: [{ title }] });
    expect(canReadCache(provider)).toBe(true);
    expect(provider.cached(ref)).toBeUndefined();
    expect(await provider.getMany([ref, { ...ref, id: '1' }])).toEqual([title]);
    expect(provider.cached(ref)).toEqual(title);
    expect(provider.cached({ ...ref, id: '1' })).toBeUndefined();
    provider.forget();
    expect(provider.cached(ref)).toBeUndefined();
    await provider.get(ref);
    expect(provider.cached(ref)).toEqual(title);
  });
});

describe('FakeMetadataProvider for music', () => {
  const radiohead = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
  const album = (
    title: string,
    year: number,
    primaryType = 'Album',
    secondaryTypes: string[] = [],
  ) => ({
    title: MetadataTitleSchema.parse({
      mediaType: 'music',
      title,
      year,
      alternativeTitles: [],
      externalIds: { musicbrainz: `00000000-0000-4000-8000-00000000${String(year)}` },
    }),
    album: { artist: 'Radiohead', artistIds: [radiohead], primaryType, secondaryTypes },
  });
  const edition = {
    id: '1834eae1-741b-3c03-9ca5-0df3decb43ea',
    title: 'OK Computer',
    status: 'Official',
    formats: ['CD'],
    discCount: 1,
    trackCount: 1,
    artist: 'Radiohead',
    artistIds: [radiohead],
    tracks: [{ discNumber: 1, trackNumber: 1, title: 'Airbag', lengthSeconds: 284 }],
  };
  const provider = new FakeMetadataProvider({
    id: 'musicbrainz',
    artists: [{ id: radiohead, name: 'Radiohead', country: 'GB' }],
    entries: [
      { ...album('OK Computer', 1997), editions: [edition] },
      album('Kid A', 2000),
      album('I Might Be Wrong', 2001, 'Album', ['Live']),
      album('Creep', 1992, 'Single'),
    ],
  });

  it('describes music, with artists and albums', async () => {
    expect(canDescribeMusic(provider)).toBe(true);
    expect(await provider.searchArtists('radio')).toEqual([
      { id: radiohead, name: 'Radiohead', country: 'GB' },
    ]);
    expect(await provider.artist('missing')).toBeUndefined();
    const found = await provider.searchAlbums('k', 2000);
    expect(found.map(({ title }) => title.title)).toEqual(['Kid A', 'OK Computer']);
    for (const one of found) expect(MetadataAlbumSchema.parse(one)).toEqual(one);
  });

  it('finds tracks with the album they are on', async () => {
    const [airbag, ...others] = await provider.searchTracks('airb');
    expect(others).toEqual([]);
    expect(MetadataTrackMatchSchema.parse(airbag)).toEqual(airbag);
    expect(airbag).toMatchObject({ title: 'Airbag', artist: 'Radiohead', lengthSeconds: 284 });
    expect(airbag?.albums.map(({ title }) => title.title)).toEqual(['OK Computer']);
    expect(await provider.searchTracks(' ')).toEqual([]);
  });

  it('lists an artist’s studio albums unless asked for more', async () => {
    const studio = await provider.artistAlbums(radiohead);
    expect(studio.map(({ title }) => title.title)).toEqual(['OK Computer', 'Kid A']);
    const all = await provider.artistAlbums(radiohead, {
      types: ['album', 'single'],
      includeSecondary: true,
    });
    expect(all.map(({ title }) => title.year)).toEqual([1992, 1997, 2000, 2001]);
  });

  it('gives editions without tracks, and one with them', async () => {
    const id = '00000000-0000-4000-8000-000000001997';
    const { tracks, artist, artistIds, ...summary } = edition;
    expect(await provider.releases(id)).toEqual([summary]);
    expect(await provider.release(edition.id)).toEqual({ ...summary, tracks, artist, artistIds });
    expect(await provider.release('missing')).toBeUndefined();
    expect(provider.calls).toContainEqual({ method: 'releases', args: [id] });
  });
});

describe('FakeIndexerProvider', () => {
  const result = IndexerResultSchema.parse({
    releaseName: 'Show.S01E02.1080p.WEB-DL.x264-GRP',
    indexerId: new FakeIndexerProvider().indexerId,
    downloadUrl: 'https://indexer.example/t/1.torrent',
    sizeBytes: 1000,
    categories: [5070],
    attributes: { language: ['English', 'Japanese'] },
  });
  const query = { mediaType: 'anime', kind: 'text', text: 'Show 2' } as const;

  it('returns seeded results, or works them out from the query', async () => {
    expect(await new FakeIndexerProvider({ results: [result] }).search(query)).toEqual([result]);
    const choosy = new FakeIndexerProvider({
      results: ({ mediaType }) => (mediaType === 'anime' ? [result] : []),
    });
    expect(await choosy.search(query)).toEqual([result]);
    expect(await choosy.search({ ...query, mediaType: 'film' })).toEqual([]);
  });

  it('serves capabilities, pages and torrents, and rejects what it does not have', async () => {
    const category = { id: 5070, name: 'Anime', mediaTypes: ['anime'], platforms: [] } as const;
    const capabilities = { categories: [category], filmIds: [], episodeIds: ['tvdb'] } as const;
    const torrent = { kind: 'file', content: new Uint8Array([1]) } as const;
    const indexer = new FakeIndexerProvider({
      capabilities,
      details: { 'https://indexer.example/1': 'Audio: English' },
      torrents: { [result.downloadUrl]: torrent },
    });
    expect(await indexer.getCapabilities()).toEqual(capabilities);
    expect(await indexer.fetchDetails('https://indexer.example/1')).toBe('Audio: English');
    expect(await indexer.fetchTorrent(result.downloadUrl)).toEqual(torrent);
    await expect(indexer.fetchDetails('https://indexer.example/2')).rejects.toMatchObject({
      kind: 'not_found',
    });
  });
});

describe('FakeDownloadClient', () => {
  const request: AddTorrentRequest = {
    source: { kind: 'magnet', magnetUri },
    mode: 'metadata_only',
    tags: ['check'],
  };
  const files = [
    { path: 'Show/01.mkv', sizeBytes: 100 },
    { path: 'Show/02.mkv', sizeBytes: 200 },
  ];

  it('checks the file list, then starts with only the wanted files', async () => {
    const client = new FakeDownloadClient();
    expect(await client.add(request)).toEqual({ infoHash: hash, alreadyPresent: false });
    expect(await client.getFiles(hash, { waitMs: 60_000 })).toBeUndefined();
    await expect(client.setWantedFiles(hash, [0])).rejects.toMatchObject({ kind: 'bad_response' });
    expect((await client.listByTag('check'))[0]?.status).toBe('downloading');

    client.setFiles(hash, files);
    const [checked] = await client.listByTag('check');
    expect(checked).toMatchObject({ status: 'paused', sizeBytes: 300 });
    await client.setWantedFiles(hash, [1]);
    expect((await client.getFiles(hash))?.map((file) => file.wanted)).toEqual([false, true]);

    await client.addTags(hash, ['grab-1', 'check']);
    await client.removeTags(hash, ['check']);
    await client.setCategory(hash, 'arrhub-anime');
    await client.start(hash);
    expect(await client.listByTag('check')).toEqual([]);
    expect(await client.listByTag('grab-1')).toMatchObject([
      { status: 'downloading', sizeBytes: 200, category: 'arrhub-anime', tags: ['grab-1'] },
    ]);
  });

  it('queues a torrent started when every download slot is taken', async () => {
    const client = new FakeDownloadClient();
    client.downloadSlots = 1;
    const other = InfoHashSchema.parse('b'.repeat(40));
    await client.add({ ...request, mode: 'start' });
    client.setFiles(other, files);
    await client.add({
      ...request,
      source: { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${other}` },
    });
    await client.start(other);
    expect((await client.listByTag('check')).map(({ status }) => status)).toEqual([
      'downloading',
      'queued',
    ]);
  });

  it('stops at once when the metadata is already known', async () => {
    const client = new FakeDownloadClient();
    client.setFiles(hash, files);
    await client.add(request);
    expect((await client.listByTag('check'))[0]?.status).toBe('paused');
  });

  it('leaves a torrent it already has alone', async () => {
    const client = new FakeDownloadClient();
    await client.add({ ...request, mode: 'start' });
    const upper = `magnet:?xt=urn:btih:${hash.toUpperCase()}`;
    const again = await client.add({ ...request, source: { kind: 'magnet', magnetUri: upper } });
    expect(again).toEqual({ infoHash: hash, alreadyPresent: true });
    expect((await client.listByTag('check'))[0]?.status).toBe('downloading');
  });

  it('gives each torrent file its own steady hash', async () => {
    const client = new FakeDownloadClient();
    const add = (byte: number) =>
      client.add({ ...request, source: { kind: 'file', content: new Uint8Array([byte]) } });
    const first = await add(1);
    expect((await add(2)).infoHash).not.toBe(first.infoHash);
    expect(await add(1)).toEqual({ infoHash: first.infoHash, alreadyPresent: true });
  });

  it('reports progress a test sets, and seeds again when restarted', async () => {
    const client = new FakeDownloadClient();
    await client.add({ ...request, mode: 'start' });
    client.update(hash, { status: 'complete', progress: 1 });
    const [done] = await client.listByTag('check');
    expect(done).toMatchObject({ status: 'complete', progress: 1 });
    await client.start(hash);
    expect((await client.listByTag('check'))[0]?.status).toBe('seeding');
  });

  it('keeps seeding limits, and removes a torrent', async () => {
    const client = new FakeDownloadClient();
    await client.add(request);
    await client.setSeedingLimits(hash, { ratio: 2, minutes: null });
    expect(client.getSeedingLimits(hash)).toEqual({ ratio: 2, minutes: null });
    await client.remove(hash, { deleteData: true });
    expect(client.calls.at(-1)).toEqual({ method: 'remove', args: [hash, { deleteData: true }] });
    expect(await client.listByTag('check')).toEqual([]);
  });

  it('ignores an unknown torrent, except when asked about its files', async () => {
    const client = new FakeDownloadClient();
    await client.start(hash);
    await client.setCategory(hash, 'x');
    await client.remove(hash, { deleteData: false });
    await expect(client.getFiles(hash)).rejects.toMatchObject({ kind: 'not_found' });
    await expect(client.setWantedFiles(hash, [0])).rejects.toMatchObject({ kind: 'not_found' });
  });

  it('reports the network binding a test sets', async () => {
    const client = new FakeDownloadClient();
    expect(await client.getNetworkBinding()).toBeUndefined();
    client.binding = { interfaceName: 'wg0', isUp: false };
    expect(await client.getNetworkBinding()).toEqual({ interfaceName: 'wg0', isUp: false });
  });
});

describe('FakeLanguageStage', () => {
  it('returns its result, or nothing', async () => {
    const context: LanguageStageContext = {
      title: film,
      preference: 'any',
      signals: [],
      findings: {},
    };
    const release = {
      id: ReleaseIdSchema.parse('123e4567-e89b-12d3-a456-426614174002'),
      indexerId: new FakeIndexerProvider().indexerId,
      releaseName: 'x',
      parsed: new FakeReleaseParser().parse('x'),
      sizeBytes: 1,
      categories: [],
      attributes: {},
      createdAt: now,
    };
    const result = { findings: { description: 'Audio: English' } };
    const stage = new FakeLanguageStage({ id: 'indexer_metadata', costTier: 1, result });
    expect(await stage.evaluate(release, context)).toEqual(result);
    expect(stage.calls).toEqual([{ method: 'evaluate', args: [release, context] }]);
    expect(await new FakeLanguageStage().evaluate(release, context)).toBeUndefined();
  });
});

describe('FakeAiClient', () => {
  const request = { system: 's', prompt: 'p', schema: z.object({ pick: z.number() }) };

  it('is unreachable until it has an answer', async () => {
    const ai = new FakeAiClient();
    expect((await ai.getStatus()).reachable).toBe(false);
    expect((await ai.complete(request)).reachable).toBe(false);
    ai.answer = ({ prompt }) => ({ pick: prompt.length });
    expect((await ai.getStatus()).reachable).toBe(true);
    expect(await ai.complete(request)).toMatchObject({ reachable: true, value: { pick: 1 } });
  });

  it('treats an answer that breaks the schema as none', async () => {
    const ai = new FakeAiClient(() => ({ pick: 'one' }));
    expect((await ai.complete(request)).reachable).toBe(false);
  });
});

describe('createFakeMediaTypeModule', () => {
  const item = { title: film, episodes: [] };

  it('has simple film rules', () => {
    const module = createFakeMediaTypeModule();
    const release = module.parser.parse('x');
    const file = { path: 'a/b.mkv', sizeBytes: 1 };
    expect(module.buildQueries(item, { kind: 'title' })).toEqual([
      { mediaType: 'film', kind: 'text', text: 'Arrival' },
    ]);
    expect(module.matchRelease({ ...release, title: 'Arrival' }, item).matches).toBe(true);
    expect(module.matchRelease(release, item).matches).toBe(false);
    expect(module.selectFiles([file], item)).toEqual([{ file, episodes: [] }]);
    expect(module.buildPath({ item, release, file, episodes: [] })).toBe('Arrival/b.mkv');
    expect(module.buildFolder?.({ item, release, file, episodes: [] })).toBe('Arrival');
  });

  it('takes replacements for any part', () => {
    const episode = EpisodeSchema.parse({
      id: '123e4567-e89b-12d3-a456-426614174003',
      titleId: film.id,
      seasonNumber: 1,
      episodeNumber: 2,
      monitored: true,
      createdAt: now,
      updatedAt: now,
    });
    const module = createFakeMediaTypeModule({
      id: 'series',
      matchRelease: () => ({ matches: true, episodes: [episode] }),
    });
    expect(module.buildQueries(item, { kind: 'episode', episode })[0]?.mediaType).toBe('series');
    expect(module.matchRelease(module.parser.parse('x'), item)).toEqual({
      matches: true,
      episodes: [episode],
    });
  });
});
