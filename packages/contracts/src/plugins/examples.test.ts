import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  IndexerIdSchema,
  InfoHashSchema,
  LanguageCodeSchema,
  ReleaseIdSchema,
  TitleSchema,
  type DownloadItemStatus,
  type IndexerId,
  type InfoHash,
  type LanguageSignal,
  type ParsedRelease,
} from '../domain/index.js';
import { FakeMetadataProvider, FakeReleaseParser } from '../fakes/index.js';
import {
  IndexerResultSchema,
  PluginError,
  type AddedTorrent,
  type AddTorrentRequest,
  type AiClient,
  type AiCompletion,
  type AiRequest,
  type AiStatus,
  type CallOptions,
  type DownloadClient,
  type IndexerCapabilities,
  type IndexerProvider,
  type IndexerQuery,
  type IndexerResult,
  type LanguageStageContext,
  type LanguageStagePlugin,
  type LanguageStageRelease,
  type LanguageStageResult,
  type MediaTypeModule,
  type MetadataProvider,
  type MetadataRef,
  type MetadataTitle,
  type NetworkBinding,
  type ReleaseParser,
  type SeedingLimits,
  type TorrentFile,
  type TorrentSource,
  type TorrentStatus,
} from './index.js';

// The README shows these examples word for word, and a test below checks it. Change both together.

async function request(url: string, options?: CallOptions, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: options?.signal ?? null });
  } catch (cause) {
    options?.signal?.throwIfAborted();
    throw new PluginError('unreachable', 'the service did not answer', { cause });
  }
  if (response.ok) return response;
  const { status } = response;
  if (status === 401 || status === 403) throw new PluginError('auth', 'the service refused us');
  if (status === 404) throw new PluginError('not_found', 'the service has no such thing');
  if (status === 429) throw new PluginError('rate_limited', 'the service asked us to slow down');
  throw new PluginError(status >= 500 ? 'unreachable' : 'bad_response', `HTTP ${String(status)}`);
}

async function readJson<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  try {
    return schema.parse(await response.json());
  } catch (cause) {
    throw new PluginError('bad_response', 'the service sent something unexpected', { cause });
  }
}

class YearParser implements ReleaseParser {
  parse(releaseName: string): ParsedRelease {
    const match = /^(.+?)[. (]+((?:19|20)\d\d)\b/.exec(releaseName);
    return {
      rawTitle: releaseName,
      ...(match?.[1] && { title: match[1].replaceAll('.', ' ') }),
      ...(match?.[2] && { year: Number(match[2]) }),
      alternativeTitles: [],
      seasons: [],
      episodes: [],
      absoluteEpisodes: [],
      complete: false,
      audioLanguages: [],
      subtitleLanguages: [],
      languageTokens: [],
      proper: /\bPROPER\b/.test(releaseName),
      repack: /\bREPACK\b/.test(releaseName),
    };
  }
}

class ExampleMetadata implements MetadataProvider {
  readonly id = 'tmdb';
  readonly #baseUrl: string;

  constructor(config: { baseUrl: string }) {
    this.#baseUrl = config.baseUrl;
  }

  async search(
    query: { mediaType: string; text: string },
    options?: CallOptions,
  ): Promise<MetadataTitle[]> {
    if (query.mediaType !== 'film') return [];
    return this.#films(`?q=${encodeURIComponent(query.text)}`, options);
  }

  async get(ref: MetadataRef, options?: CallOptions): Promise<MetadataTitle | undefined> {
    if (ref.mediaType !== 'film' || ref.source !== 'tmdb') return undefined;
    const [film] = await this.#films(`?id=${encodeURIComponent(ref.id)}`, options);
    return film;
  }

  getChildren() {
    return Promise.resolve(undefined);
  }

  discover() {
    return Promise.resolve([]);
  }

  async #films(query: string, options?: CallOptions): Promise<MetadataTitle[]> {
    const response = await request(`${this.#baseUrl}/films${query}`, options);
    const films = await readJson(response, z.array(z.object({ id: z.number(), name: z.string() })));
    return films.map(({ id, name }) => ({
      mediaType: 'film',
      title: name,
      alternativeTitles: [],
      externalIds: { tmdb: String(id) },
    }));
  }
}

class ExampleIndexer implements IndexerProvider {
  readonly indexerId: IndexerId;
  readonly #baseUrl: string;

  constructor(config: { indexerId: IndexerId; baseUrl: string }) {
    this.indexerId = config.indexerId;
    this.#baseUrl = config.baseUrl;
  }

  getCapabilities(): Promise<IndexerCapabilities> {
    const films = { id: 2000, name: 'Movies', mediaTypes: ['film'], platforms: [] } as const;
    return Promise.resolve({ categories: [films], filmIds: [], episodeIds: [] });
  }

  async search(query: IndexerQuery, options?: CallOptions): Promise<IndexerResult[]> {
    if (query.mediaType !== 'film') return [];
    const text = query.kind === 'text' ? query.text : query.title;
    const url = `${this.#baseUrl}/search?cat=2000&q=${encodeURIComponent(text)}`;
    const rows = await readJson(
      await request(url, options),
      z.array(z.record(z.string(), z.unknown())),
    );
    // One bad row shouldn't lose the rest.
    return rows.flatMap((row) => {
      const result = IndexerResultSchema.safeParse({
        releaseName: row.name,
        indexerId: this.indexerId,
        downloadUrl: row.link,
        sizeBytes: row.size,
        categories: [2000],
        attributes: {},
      });
      return result.success ? [result.data] : [];
    });
  }

  async test(options?: CallOptions): Promise<void> {
    await this.search({ mediaType: 'film', kind: 'text', text: '' }, options);
  }

  async fetchDetails(detailsUrl: string, options?: CallOptions): Promise<string> {
    return (await request(detailsUrl, options)).text();
  }

  async fetchTorrent(downloadUrl: string, options?: CallOptions): Promise<TorrentSource> {
    if (downloadUrl.startsWith('magnet:')) return { kind: 'magnet', magnetUri: downloadUrl };
    const body = await (await request(downloadUrl, options)).arrayBuffer();
    return { kind: 'file', content: new Uint8Array(body) };
  }
}

class ExampleDownloadClient implements DownloadClient {
  readonly #baseUrl: string;
  readonly #password: string;

  constructor(config: { baseUrl: string; password: string }) {
    this.#baseUrl = config.baseUrl;
    this.#password = config.password;
  }

  async test(options?: CallOptions): Promise<void> {
    await this.#post('version', {}, options);
  }

  async add(torrent: AddTorrentRequest, options?: CallOptions): Promise<AddedTorrent> {
    const { source, mode, category, tags } = torrent;
    const data =
      source.kind === 'magnet' ? source.magnetUri : Buffer.from(source.content).toString('base64');
    const body = { data, stopAfterMetadata: mode === 'metadata_only', category, tags };
    const added = z.object({ hash: InfoHashSchema, existed: z.boolean() });
    const { hash, existed } = await readJson(await this.#post('add', body, options), added);
    return { infoHash: hash, alreadyPresent: existed };
  }

  async getFiles(
    infoHash: InfoHash,
    options: CallOptions & { waitMs?: number } = {},
  ): Promise<TorrentFile[] | undefined> {
    const response = await this.#post('files', { infoHash, waitMs: options.waitMs ?? 0 }, options);
    const file = z.object({ name: z.string(), size: z.number(), skip: z.boolean() });
    const files = await readJson(response, z.array(file).nullable());
    return files?.map(({ name, size, skip }, index) => ({
      index,
      path: name,
      sizeBytes: size,
      wanted: !skip,
    }));
  }

  async setWantedFiles(infoHash: InfoHash, indexes: readonly number[], options?: CallOptions) {
    await this.#post('want', { infoHash, indexes }, options);
  }

  async listByTag(tag: string, options?: CallOptions): Promise<TorrentStatus[]> {
    const states: Record<string, Exclude<DownloadItemStatus, 'imported'>> = {
      getting: 'downloading',
      sharing: 'seeding',
      done: 'complete',
    };
    const torrent = z.object({
      hash: InfoHashSchema,
      name: z.string(),
      state: z.string(),
      size: z.number(),
      got: z.number(),
    });
    const torrents = await readJson(await this.#post('list', { tag }, options), z.array(torrent));
    return torrents.map(({ hash, name, state, size, got }) => ({
      infoHash: hash,
      torrentName: name,
      sizeBytes: size,
      downloadedBytes: got,
      progress: size === 0 ? 0 : got / size,
      status: states[state] ?? 'error',
      tags: [tag],
      downloadBytesPerSecond: 0,
      savePath: '/downloads',
    }));
  }

  async setCategory(infoHash: InfoHash, category: string, options?: CallOptions) {
    await this.#post('category', { infoHash, category }, options);
  }

  async addTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions) {
    await this.#post('tag', { infoHash, tags }, options);
  }

  async removeTags(infoHash: InfoHash, tags: readonly string[], options?: CallOptions) {
    await this.#post('untag', { infoHash, tags }, options);
  }

  async start(infoHash: InfoHash, options?: CallOptions) {
    await this.#post('start', { infoHash }, options);
  }

  async remove(infoHash: InfoHash, options: CallOptions & { deleteData: boolean }) {
    await this.#post('remove', { infoHash, deleteData: options.deleteData }, options);
  }

  async setSeedingLimits(infoHash: InfoHash, limits: SeedingLimits, options?: CallOptions) {
    await this.#post('limits', { infoHash, ...limits }, options);
  }

  async getNetworkBinding(options?: CallOptions): Promise<NetworkBinding | undefined> {
    const network = z.object({ boundTo: z.string(), interfacesUp: z.array(z.string()) });
    const response = await this.#post('network', {}, options);
    const { boundTo, interfacesUp } = await readJson(response, network);
    if (boundTo === '') return undefined;
    return { interfaceName: boundTo, isUp: interfacesUp.includes(boundTo) };
  }

  #post(action: string, body: object, options?: CallOptions): Promise<Response> {
    return request(`${this.#baseUrl}/${action}`, options, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.#password}` },
      body: JSON.stringify(body),
    });
  }
}

class DualAudioStage implements LanguageStagePlugin {
  readonly id = 'release_name';
  readonly costTier = 0;

  evaluate(
    release: LanguageStageRelease,
    context: LanguageStageContext,
  ): Promise<LanguageStageResult | undefined> {
    const { originalLanguage } = context.title;
    if (!/\bdual[ .-]?audio\b/i.test(release.releaseName) || originalLanguage === undefined) {
      return Promise.resolve(undefined);
    }
    const signal: LanguageSignal = {
      stage: this.id,
      audioLanguages: [...new Set([originalLanguage, LanguageCodeSchema.parse('en')])],
      subtitleLanguages: [],
      confidence: 0.7,
      reasons: ['The name says dual audio'],
      checkedAt: new Date().toISOString(),
    };
    return Promise.resolve({ signal });
  }
}

class ExampleAiClient implements AiClient {
  readonly #config: { baseUrl: string; model: string; timeoutMs: number };

  constructor(config: { baseUrl: string; model: string; timeoutMs: number }) {
    this.#config = config;
  }

  async complete<T>(ask: AiRequest<T>, options?: CallOptions): Promise<AiCompletion<T>> {
    const { baseUrl, model, timeoutMs } = this.#config;
    const timeout = AbortSignal.timeout(ask.timeoutMs ?? timeoutMs);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    const { system, prompt } = ask;
    const body = JSON.stringify({ model, system, prompt, schema: z.toJSONSchema(ask.schema) });
    try {
      const response = await request(`${baseUrl}/ask`, { signal }, { method: 'POST', body });
      const value = await readJson(response, ask.schema);
      return { reachable: true, endpoint: 'local', model, value };
    } catch {
      options?.signal?.throwIfAborted();
      return { reachable: false, reason: 'the model gave no usable answer' };
    }
  }

  async getStatus(options?: CallOptions): Promise<AiStatus> {
    const { baseUrl, model } = this.#config;
    try {
      await request(`${baseUrl}/health`, options);
      return { reachable: true, endpoint: 'local', model };
    } catch {
      options?.signal?.throwIfAborted();
      return { reachable: false, reason: 'the model is not running' };
    }
  }
}

function createFilmModule(metadata: MetadataProvider, parser: ReleaseParser): MediaTypeModule {
  return {
    id: 'film',
    metadata,
    parser,
    buildQueries: ({ title }) =>
      [title.title, ...title.alternativeTitles].map((name) => ({
        mediaType: 'film',
        kind: 'film',
        title: name,
        ...(title.year !== undefined && { year: title.year }),
        externalIds: title.externalIds,
      })),
    matchRelease: (release, { title }) => {
      const names = [title.title, ...title.alternativeTitles].map((name) => name.toLowerCase());
      if (!names.includes(release.title?.toLowerCase() ?? '')) {
        return { matches: false, reason: 'different title' };
      }
      if (release.year !== title.year) return { matches: false, reason: 'different year' };
      return { matches: true, episodes: [] };
    },
    selectFiles: (files) =>
      files
        .filter(({ path }) => /\.(mkv|mp4)$/i.test(path) && !/\bsample\b/i.test(path))
        .map((file) => ({ file, episodes: [] })),
    buildPath: ({ item, file }) => {
      const { title, year } = item.title;
      const name = year === undefined ? title : `${title} (${String(year)})`;
      return `${name}/${name}${/\.\w+$/.exec(file.path)?.[0] ?? ''}`;
    },
  };
}

const hash = InfoHashSchema.parse('dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c');
const indexerId = IndexerIdSchema.parse('123e4567-e89b-12d3-a456-426614174000');
const now = '2026-01-02T03:04:05Z';
const film = TitleSchema.parse({
  id: '123e4567-e89b-12d3-a456-426614174001',
  mediaType: 'film',
  title: 'Your Name.',
  year: 2016,
  originalLanguage: 'ja',
  externalIds: { tmdb: '372058' },
  alternativeTitles: [],
  monitored: true,
  waitForMatch: false,
  createdAt: now,
  updatedAt: now,
});

function answerWith(body: unknown, status = 200) {
  const fetch = vi.fn<typeof globalThis.fetch>(() =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the README', () => {
  const read = (path: string) =>
    readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

  it('shows these examples word for word', () => {
    const source = read('./examples.test.ts');
    const blocks = [...read('../../README.md').matchAll(/```ts\n(.*?)```/gs)];
    expect(blocks).toHaveLength(8);
    for (const [, block] of blocks) expect(source).toContain(block);
  });
});

describe('the example implementations', () => {
  it.each([
    [401, 'auth'],
    [404, 'not_found'],
    [429, 'rate_limited'],
    [503, 'unreachable'],
    [400, 'bad_response'],
  ])('report HTTP %i as %s', async (status, kind) => {
    answerWith({}, status);
    const provider = new ExampleMetadata({ baseUrl: 'http://films.test' });
    await expect(provider.search({ mediaType: 'film', text: 'x' })).rejects.toMatchObject({ kind });
  });

  it('report an unexpected answer as bad_response', async () => {
    answerWith({ not: 'a list' });
    const provider = new ExampleMetadata({ baseUrl: 'http://films.test' });
    await expect(provider.search({ mediaType: 'film', text: 'x' })).rejects.toMatchObject({
      kind: 'bad_response',
    });
  });

  it('parse a film name', () => {
    expect(new YearParser().parse('Arrival.2016.PROPER.1080p.BluRay.x264-GRP')).toMatchObject({
      title: 'Arrival',
      year: 2016,
      proper: true,
      repack: false,
    });
    expect(new YearParser().parse('nonsense').title).toBeUndefined();
  });

  it('look up metadata', async () => {
    const fetch = answerWith([{ id: 329865, name: 'Arrival' }]);
    const provider = new ExampleMetadata({ baseUrl: 'http://films.test' });
    const arrival = {
      mediaType: 'film',
      title: 'Arrival',
      alternativeTitles: [],
      externalIds: { tmdb: '329865' },
    };
    const ref = { mediaType: 'film', source: 'tmdb', id: '329865' } as const;
    expect(await provider.search({ mediaType: 'film', text: 'a b' })).toEqual([arrival]);
    expect(fetch.mock.calls[0]?.[0]).toBe('http://films.test/films?q=a%20b');
    expect(await provider.get(ref)).toEqual(arrival);
    expect(await provider.get({ ...ref, source: 'imdb' })).toBeUndefined();
  });

  it('search an indexer and skip a bad row', async () => {
    const link = `magnet:?xt=urn:btih:${hash}`;
    answerWith([
      { name: 'Arrival.2016.1080p', link, size: 5 },
      { name: 'Bad', link: 'javascript:alert(1)', size: 5 },
    ]);
    const indexer = new ExampleIndexer({ indexerId, baseUrl: 'http://indexer.test' });
    const results = await indexer.search({ mediaType: 'film', kind: 'film', title: 'Arrival' });
    expect(results.map((result) => result.releaseName)).toEqual(['Arrival.2016.1080p']);
    expect(await indexer.fetchTorrent(link)).toEqual({ kind: 'magnet', magnetUri: link });
    expect(await indexer.search({ mediaType: 'game', kind: 'text', text: 'x' })).toEqual([]);
  });

  it('drive a download client', async () => {
    const client = new ExampleDownloadClient({ baseUrl: 'http://client.test', password: 'p' });
    const fetch = answerWith({ hash, existed: false });
    const source = { kind: 'magnet', magnetUri: `magnet:?xt=urn:btih:${hash}` } as const;
    expect(await client.add({ source, mode: 'metadata_only', tags: ['grab-1'] })).toEqual({
      infoHash: hash,
      alreadyPresent: false,
    });
    expect(fetch.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ data: source.magnetUri, stopAfterMetadata: true, tags: ['grab-1'] }),
    );
    answerWith(null);
    expect(await client.getFiles(hash)).toBeUndefined();
    answerWith([{ hash, name: 'Show', state: 'getting', size: 200, got: 50 }]);
    expect(await client.listByTag('grab-1')).toMatchObject([
      { infoHash: hash, status: 'downloading', progress: 0.25 },
    ]);
    answerWith({ boundTo: 'wg0', interfacesUp: ['eth0'] });
    expect(await client.getNetworkBinding()).toEqual({ interfaceName: 'wg0', isUp: false });
  });

  it('read a language from a release name', async () => {
    const context: LanguageStageContext = {
      title: film,
      preference: 'english_preferred',
      signals: [],
      findings: {},
    };
    const evaluate = (releaseName: string) =>
      new DualAudioStage().evaluate(
        {
          id: ReleaseIdSchema.parse('123e4567-e89b-12d3-a456-426614174002'),
          indexerId,
          releaseName,
          parsed: new FakeReleaseParser().parse(releaseName),
          sizeBytes: 1,
          categories: [],
          attributes: {},
          createdAt: now,
        },
        context,
      );
    const result = await evaluate('[Group] Your Name [1080p][Dual-Audio]');
    expect(result?.signal?.audioLanguages).toEqual(['ja', 'en']);
    expect(await evaluate('[Group] Your Name [1080p]')).toBeUndefined();
  });

  it('ask an AI, and cope without one', async () => {
    const ai = new ExampleAiClient({ baseUrl: 'http://ai.test', model: 'small', timeoutMs: 1000 });
    const ask = { system: 's', prompt: 'p', schema: z.object({ pick: z.number() }) };
    answerWith({ pick: 2 });
    expect(await ai.complete(ask)).toEqual({
      reachable: true,
      endpoint: 'local',
      model: 'small',
      value: { pick: 2 },
    });
    answerWith({ pick: 'two' });
    expect((await ai.complete(ask)).reachable).toBe(false);
    answerWith({}, 503);
    expect((await ai.getStatus()).reachable).toBe(false);
    await expect(ai.complete(ask, { signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('describe films', () => {
    const films = createFilmModule(new FakeMetadataProvider(), new YearParser());
    const item = { title: { ...film, alternativeTitles: ['Kimi no Na wa'] }, episodes: [] };
    const release = films.parser.parse('Kimi.no.Na.wa.2016.1080p.BluRay.x264-GRP');
    expect(films.buildQueries(item, { kind: 'title' })).toHaveLength(2);
    expect(films.matchRelease(release, item)).toEqual({ matches: true, episodes: [] });
    expect(films.matchRelease({ ...release, year: 1996 }, item)).toEqual({
      matches: false,
      reason: 'different year',
    });
    const kept = films.selectFiles(
      ['a/Sample/sample.mkv', 'a/film.mkv', 'a/info.nfo'].map((path) => ({ path, sizeBytes: 1 })),
      item,
    );
    expect(kept.map(({ file }) => file.path)).toEqual(['a/film.mkv']);
    expect(kept.map((file) => films.buildPath({ ...file, item, release }))).toEqual([
      'Your Name. (2016)/Your Name. (2016).mkv',
    ]);
  });
});
