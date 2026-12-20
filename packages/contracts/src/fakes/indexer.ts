import { IndexerIdSchema, type IndexerId } from '../domain/index.js';
import {
  PluginError,
  type CallOptions,
  type IndexerCapabilities,
  type IndexerProvider,
  type IndexerQuery,
  type IndexerResult,
  type TorrentSource,
} from '../plugins/index.js';
import { Fake } from './fake.js';

export interface FakeIndexerSeed {
  indexerId?: IndexerId;
  capabilities?: IndexerCapabilities;
  /** What every search returns, or a function of the query. */
  results?: IndexerResult[] | ((query: IndexerQuery) => IndexerResult[]);
  /** Details pages by URL. */
  details?: Record<string, string>;
  /** Torrents by download URL. A magnet link needs no entry. */
  torrents?: Record<string, TorrentSource>;
}

export class FakeIndexerProvider
  extends Fake<'getCapabilities' | 'search' | 'test' | 'fetchDetails' | 'fetchTorrent'>
  implements IndexerProvider
{
  readonly indexerId: IndexerId;
  readonly #seed: FakeIndexerSeed;

  constructor(seed: FakeIndexerSeed = {}) {
    super();
    this.indexerId =
      seed.indexerId ?? IndexerIdSchema.parse('00000000-0000-4000-8000-000000000001');
    this.#seed = seed;
  }

  getCapabilities(options?: CallOptions): Promise<IndexerCapabilities> {
    return this.respond(
      'getCapabilities',
      [],
      options,
      () => this.#seed.capabilities ?? { categories: [], filmIds: [], episodeIds: [] },
    );
  }

  search(query: IndexerQuery, options?: CallOptions): Promise<IndexerResult[]> {
    const { results = [] } = this.#seed;
    return this.respond('search', [query], options, () =>
      typeof results === 'function' ? results(query) : [...results],
    );
  }

  test(options?: CallOptions): Promise<void> {
    return this.respond('test', [], options, () => undefined);
  }

  fetchDetails(detailsUrl: string, options?: CallOptions): Promise<string> {
    return this.respond('fetchDetails', [detailsUrl], options, () =>
      found(this.#seed.details?.[detailsUrl], 'details page'),
    );
  }

  fetchTorrent(downloadUrl: string, options?: CallOptions): Promise<TorrentSource> {
    return this.respond('fetchTorrent', [downloadUrl], options, () =>
      downloadUrl.startsWith('magnet:')
        ? { kind: 'magnet', magnetUri: downloadUrl }
        : found(this.#seed.torrents?.[downloadUrl], 'torrent'),
    );
  }
}

function found<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new PluginError('not_found', `no such ${what}`);
  return value;
}
