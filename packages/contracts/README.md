# @arrhub/contracts

The types every ArrHub package shares. The domain model is in `src/domain`, and the interfaces a
module implements to plug into the server are in `src/plugins`. Import both from
`@arrhub/contracts`.

## Rules for every plugin

- Construct a plugin with its own settings and credentials. They never appear in what it takes or
  returns, because the MCP server and the AI may see that.
- A call that uses the network takes an optional `signal`. Pass it on, and reject with its reason
  when it aborts.
- Report any other failure as a `PluginError`. Its `kind` tells the caller what to do next. The AI
  client is the exception: having no AI is an ordinary result.
- Check data from outside with zod before returning it.

## Fakes

`@arrhub/contracts/fakes` has an in-memory version of each interface, so a package can be tested
without real services. Those with async methods record their `calls`, and `fail` makes a method
reject.

```js
const indexer = new FakeIndexerProvider({ results: [result] });
indexer.fail('search', new PluginError('rate_limited', 'slow down'));
```

## Golden release names

`@arrhub/contracts/testing` has `loadReleaseCases`, which reads the labelled names in
[`fixtures/releases`](../../fixtures/releases/README.md). Use it only in tests: it reads from the
repository.

## Examples

One small implementation of each interface, for made-up services. They live in
[`src/plugins/examples.test.ts`](src/plugins/examples.test.ts), which typechecks and runs them, and
fails if this page differs.

They share two helpers, which turn a failed request or a strange answer into a `PluginError`:

```ts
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
```

### ReleaseParser

```ts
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
```

### MetadataProvider

```ts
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
```

### IndexerProvider

```ts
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
```

### DownloadClient

```ts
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
```

### LanguageStagePlugin

```ts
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
```

### AiClient

```ts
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
```

### MediaTypeModule

```ts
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
```
