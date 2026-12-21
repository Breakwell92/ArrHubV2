import {
  PluginError,
  type CallOptions,
  type IndexerCapabilities,
  type IndexerId,
  type IndexerProvider,
  type IndexerQuery,
  type IndexerResult,
  type TorrentSource,
} from '@arrhub/contracts';
import type { XmlElement } from '@rgrove/parse-xml';
import { CloudflareGate } from '../flaresolverr/gate.js';
import { readCaps, type TorznabCaps } from './caps.js';
import { documentError } from './errors.js';
import { readFeed } from './feed.js';
import { decodeText, HttpClient, isMagnet, statusError, type HttpResponse } from './http.js';
import { buildSearch, buildTestSearch } from './query.js';
import { orAborted } from './rate-limiter.js';
import { secretsInAddress } from './secrets.js';
import { parseDocument } from './xml.js';

const capsLifetimeMs = 24 * 60 * 60 * 1000;

export interface TorznabConfig {
  indexerId: IndexerId;
  /** The site's address, or its whole API address. `/api` is added when no part of it is `api`. */
  baseUrl: string;
  apiKey?: string | undefined;
  /** The least time between two requests. 2 seconds by default, as in Prowlarr and Sonarr. */
  minIntervalMs?: number | undefined;
  /** 30 seconds by default. */
  timeoutMs?: number | undefined;
  /**
   * Where FlareSolverr is, read on each request. When set, a request that Cloudflare blocks gets
   * cookies through it and is sent again with them, as are later ones until they end.
   */
  flareSolverrUrl?: (() => string | undefined) | undefined;
}

/** A Torznab indexer: a site with its own API, or one behind Prowlarr or Jackett. */
export class TorznabIndexer implements IndexerProvider {
  readonly indexerId: IndexerId;
  readonly #apiUrl: URL;
  readonly #hasApiKey: boolean;
  readonly #secrets: readonly string[];
  readonly #http: HttpClient;
  readonly #gate: CloudflareGate;
  #caps: { value: TorznabCaps; loadedAt: number } | undefined;
  #loadingCaps: Promise<unknown> | undefined;

  constructor({
    indexerId,
    baseUrl,
    apiKey,
    minIntervalMs,
    timeoutMs,
    flareSolverrUrl,
  }: TorznabConfig) {
    this.indexerId = indexerId;
    this.#apiUrl = new URL(baseUrl);
    const path = this.#apiUrl.pathname.replace(/\/+$/, '');
    this.#apiUrl.pathname = /\/api(?:\/|$)/i.test(path) ? path : `${path}/api`;
    this.#hasApiKey = Boolean(apiKey);
    this.#secrets = [...secretsInAddress(this.#apiUrl), ...(apiKey ? [apiKey] : [])];
    if (apiKey) this.#apiUrl.searchParams.set('apikey', apiKey);
    this.#gate = new CloudflareGate(flareSolverrUrl);
    const { headersFor } = this.#gate;
    this.#http = new HttpClient({ secrets: this.#secrets, minIntervalMs, timeoutMs, headersFor });
  }

  async getCapabilities(options?: CallOptions): Promise<IndexerCapabilities> {
    return (await this.#getCaps(options)).capabilities;
  }

  async search(query: IndexerQuery, options?: CallOptions): Promise<IndexerResult[]> {
    const parameters = buildSearch(query, await this.#getCaps(options));
    return parameters ? this.#find(parameters, options) : [];
  }

  /** Searches too, because most sites describe themselves without checking the key. */
  async test(options?: CallOptions): Promise<void> {
    await this.#find(buildTestSearch(await this.#loadCaps(options)), options);
  }

  async fetchDetails(detailsUrl: string, options?: CallOptions): Promise<string> {
    const response = await this.#get(detailsUrl, options);
    const error = statusError(response);
    if (error) throw error;
    return decodeText(response);
  }

  async fetchTorrent(downloadUrl: string, options?: CallOptions): Promise<TorrentSource> {
    options?.signal?.throwIfAborted();
    if (isMagnet(downloadUrl)) return { kind: 'magnet', magnetUri: downloadUrl };
    const response = await this.#get(downloadUrl, options);
    if (response.magnetUri) return { kind: 'magnet', magnetUri: response.magnetUri };
    this.#check(response);
    if (looksLikeTorrent(response.body)) return { kind: 'file', content: response.body };
    // Some sites send the magnet link as the file.
    const text = decodeText(response).trim();
    if (isMagnet(text) && !/\s/.test(text)) return { kind: 'magnet', magnetUri: text };
    throw new PluginError('bad_response', 'the download link did not lead to a torrent');
  }

  async #getCaps(options?: CallOptions): Promise<TorznabCaps> {
    // Searches that start together share one request. If it fails, the next one tries itself.
    while (this.#loadingCaps) await orAborted(this.#loadingCaps, options?.signal);
    options?.signal?.throwIfAborted();
    if (this.#caps && Date.now() - this.#caps.loadedAt < capsLifetimeMs) return this.#caps.value;
    const loading = this.#loadCaps(options);
    this.#loadingCaps = loading
      .catch(() => undefined)
      .finally(() => {
        this.#loadingCaps = undefined;
      });
    return loading;
  }

  async #loadCaps(options?: CallOptions): Promise<TorznabCaps> {
    const value = readCaps(await this.#ask({ t: 'caps' }, options));
    this.#caps = { value, loadedAt: Date.now() };
    return value;
  }

  async #find(parameters: Record<string, string>, options?: CallOptions): Promise<IndexerResult[]> {
    return readFeed(await this.#ask(parameters, options), {
      indexerId: this.indexerId,
      origin: this.#apiUrl.origin,
      secrets: this.#secrets,
    });
  }

  async #ask(parameters: Record<string, string>, options?: CallOptions): Promise<XmlElement> {
    const url = new URL(this.#apiUrl);
    for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
    // Some sites don't read + as a space.
    url.search = url.search.replaceAll('+', '%20');
    const response = await this.#get(url.href, options);
    this.#check(response);
    return parseDocument(decodeText(response));
  }

  /**
   * Past Cloudflare with FlareSolverr's cookies. FlareSolverr only opens the home page, so the key
   * in the link never goes to it, and a browser could not hand back the feed as it is anyway.
   */
  #get(url: string, options?: CallOptions): Promise<HttpResponse> {
    return this.#gate.pass(url, () => this.#http.get(url, options), undefined, options);
  }

  /** Throws when the status or an error document says it failed. */
  #check(response: HttpResponse): void {
    const byStatus = statusError(response);
    // For a refused key or a rate limit the status is enough. Otherwise the document says more.
    if (byStatus?.kind === 'auth' || byStatus?.kind === 'rate_limited') throw byStatus;
    const error = this.#errorIn(response, byStatus?.retryAfterSeconds) ?? byStatus;
    if (error) throw error;
  }

  #errorIn(response: HttpResponse, retryAfterSeconds?: number): PluginError | undefined {
    const text = decodeText(response);
    // So a feed isn't parsed twice.
    if (!/^\s*(?:<\?xml[^>]*>\s*)?<error\b/i.test(text)) return undefined;
    return documentError(parseDocument(text), { hasApiKey: this.#hasApiKey, retryAfterSeconds });
  }
}

/** A torrent is a bencoded dictionary with an info dictionary in it. */
function looksLikeTorrent(content: Uint8Array): boolean {
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  return bytes[0] === 0x64 && bytes.at(-1) === 0x65 && bytes.includes('4:infod');
}
