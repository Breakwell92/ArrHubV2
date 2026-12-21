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
import {
  decodeText,
  HttpClient,
  isMagnet,
  statusError,
  type HttpResponse,
} from '../torznab/http.js';
import { secretsInAddress } from '../torznab/secrets.js';
import { solve } from '../flaresolverr/flaresolverr.js';
import type { CardigannDefinition, PathDefinition } from './definition.js';
import { DefinitionError } from './errors.js';
import { PostClient } from './post.js';
import { queryVariables, testVariables, withKeywords } from './query.js';
import { readFields, toResult, type ResultContext } from './results.js';
import { readRows } from './selectors.js';
import { render, type Value } from './template.js';

export interface CardigannConfig {
  indexerId: IndexerId;
  definition: CardigannDefinition;
  /** The site's address. The definition's first link by default. A mirror can go here. */
  baseUrl?: string | undefined;
  /** Values for the definition's settings, by name. The rest keep their defaults. */
  settings?: Readonly<Record<string, string | boolean>> | undefined;
  /** The least time between requests. 2 seconds, or the definition's delay if that is longer. */
  minIntervalMs?: number | undefined;
  /** 30 seconds by default. */
  timeoutMs?: number | undefined;
  /**
   * Where FlareSolverr is, read on each request so a change applies at once. When set, a search
   * page that Cloudflare blocks is fetched again through it.
   */
  flareSolverrUrl?: (() => string | undefined) | undefined;
}

interface Request {
  url: string;
  path: PathDefinition;
  body?: { text: string; contentType: string } | undefined;
}

/** A public site scraped by a Cardigann-style definition. Make definitions with `parseDefinition`. */
export class CardigannIndexer implements IndexerProvider {
  readonly indexerId: IndexerId;
  readonly #definition: CardigannDefinition;
  readonly #siteLink: string;
  readonly #config: Map<string, Value>;
  readonly #secrets: readonly string[];
  readonly #http: HttpClient;
  readonly #post: PostClient;
  readonly #flareSolverrUrl: (() => string | undefined) | undefined;

  constructor({
    indexerId,
    definition,
    baseUrl,
    settings,
    minIntervalMs,
    timeoutMs,
    flareSolverrUrl,
  }: CardigannConfig) {
    this.indexerId = indexerId;
    this.#flareSolverrUrl = flareSolverrUrl;
    this.#definition = definition;
    const link = new URL(baseUrl ?? definition.links[0] ?? '');
    if (!['http:', 'https:'].includes(link.protocol)) {
      throw new DefinitionError('the address must be an http or https link');
    }
    if (!link.pathname.endsWith('/')) link.pathname += '/';
    this.#siteLink = link.href;
    this.#secrets = secretsInAddress(link);
    this.#config = readSettings(definition, settings);
    this.#config.set('.Config.sitelink', this.#siteLink);
    const interval = minIntervalMs ?? Math.max(2000, definition.requestDelayMs);
    const timeout = timeoutMs ?? 30_000;
    this.#http = new HttpClient({
      secrets: this.#secrets,
      minIntervalMs: interval,
      timeoutMs: timeout,
    });
    this.#post = new PostClient({ minIntervalMs: interval, timeoutMs: timeout });
  }

  getCapabilities(options?: CallOptions): Promise<IndexerCapabilities> {
    options?.signal?.throwIfAborted();
    const { categories, modes, allowTvSearchImdb } = this.#definition;
    const tv = modes['tv-search'];
    return Promise.resolve({
      categories: categories.map(({ category }) => category),
      filmIds: modes['movie-search']?.has('imdbid') ? ['imdb'] : [],
      episodeIds: [
        ...(tv?.has('tvdbid') ? (['tvdb'] as const) : []),
        ...(tv?.has('imdbid') && allowTvSearchImdb ? (['imdb'] as const) : []),
      ],
    });
  }

  async search(query: IndexerQuery, options?: CallOptions): Promise<IndexerResult[]> {
    options?.signal?.throwIfAborted();
    const found = queryVariables(query, this.#definition);
    if (!found) return [];
    return this.#find(found.variables, found.siteCategories, options);
  }

  /** Asks for the newest releases, and fails when the page has none: the site may have changed. */
  async test(options?: CallOptions): Promise<void> {
    const variables = testVariables(this.#definition);
    const categories = variables.get('.Categories') as string[];
    const results = await this.#find(variables, categories, options);
    if (results.length === 0) {
      throw new PluginError('bad_response', 'the indexer answered, but no results could be read');
    }
  }

  async fetchDetails(detailsUrl: string, options?: CallOptions): Promise<string> {
    const response = await this.#http.get(detailsUrl, options);
    const error = statusError(response);
    if (error) throw error;
    return decodeText(response);
  }

  async fetchTorrent(downloadUrl: string, options?: CallOptions): Promise<TorrentSource> {
    options?.signal?.throwIfAborted();
    if (isMagnet(downloadUrl)) return { kind: 'magnet', magnetUri: downloadUrl };
    const response = await this.#http.get(downloadUrl, options);
    if (response.magnetUri) return { kind: 'magnet', magnetUri: response.magnetUri };
    const error = statusError(response);
    if (error) throw error;
    if (looksLikeTorrent(response.body)) return { kind: 'file', content: response.body };
    const text = decodeText(response).trim();
    if (isMagnet(text) && !/\s/.test(text)) return { kind: 'magnet', magnetUri: text };
    throw new PluginError('bad_response', 'the download link did not lead to a torrent');
  }

  async #find(
    queryValues: ReadonlyMap<string, Value>,
    siteCategories: readonly string[],
    options?: CallOptions,
  ): Promise<IndexerResult[]> {
    const variables = withKeywords(new Map([...this.#config, ...queryValues]), this.#definition);
    const context: ResultContext = {
      indexerId: this.indexerId,
      siteLink: this.#siteLink,
      categories: this.#definition.categories,
      secrets: this.#secrets,
    };
    const results = new Map<string, IndexerResult>();
    for (const request of this.#requests(variables, siteCategories)) {
      const body = await this.#page(request, options);
      const { rows } = this.#definition.search;
      const rendered = { ...rows, selector: render(rows.selector, variables) };
      for (const row of readRows(body, request.path.response, rendered)) {
        const fields = readFields(row, this.#definition.search.fields, variables);
        const result = fields && toResult(fields, context);
        // The same release can come from more than one path.
        const key = result && (result.infoHash ?? result.downloadUrl);
        if (result && key && !results.has(key)) results.set(key, result);
      }
    }
    return [...results.values()];
  }

  /** One request for each path that is for any of the categories searched. */
  #requests(variables: ReadonlyMap<string, Value>, siteCategories: readonly string[]): Request[] {
    const { paths, inputs } = this.#definition.search;
    return paths
      .filter(
        ({ categories }) =>
          categories.length === 0 || categories.some((id) => siteCategories.includes(id)),
      )
      .map((path) => {
        // Values in a path are encoded for a URL, as in Cardigann, with a space as +.
        const address = render(path.path, variables, encodeValue);
        const url = new URL(address, this.#siteLink);
        const all = { ...(path.inheritInputs ? inputs : {}), ...path.inputs };
        const form = new URLSearchParams();
        for (const [name, source] of Object.entries(all))
          form.append(name, render(source, variables));
        if (path.body !== undefined) {
          const text = render(path.body, variables, escapeJson);
          if (!isJson(text))
            throw new PluginError('bad_response', 'the definition built a broken request');
          if (form.size > 0) appendQuery(url, form);
          return { url: url.href, path, body: { text, contentType: 'application/json' } };
        }
        if (path.method === 'post') {
          return {
            url: url.href,
            path,
            body: { text: form.toString(), contentType: 'application/x-www-form-urlencoded' },
          };
        }
        appendQuery(url, form);
        return { url: url.href, path };
      });
  }

  /** A search page's text, through FlareSolverr if Cloudflare blocks it and one is set. */
  async #page(request: Request, options?: CallOptions): Promise<string> {
    const response = request.body
      ? await this.#post.post(request.url, request.body.text, request.body.contentType, options)
      : await this.#http.get(request.url, options);
    if (!isBlocked(request, response)) return checked(response);
    const address = this.#flareSolverrUrl?.();
    if (address === undefined) {
      const hint = this.#flareSolverrUrl ? '. Set the FlareSolverr address in Settings' : '';
      throw new PluginError('auth', `Cloudflare blocked the request${hint}`);
    }
    const solved = await solve(address, request, options);
    if (isBlocked(request, solved)) {
      throw new PluginError('auth', 'FlareSolverr could not get past Cloudflare');
    }
    return checked(solved);
  }
}

function readSettings(
  definition: CardigannDefinition,
  values: Readonly<Record<string, string | boolean>> = {},
): Map<string, Value> {
  const config = new Map<string, Value>();
  for (const name of Object.keys(values)) {
    if (!definition.settings.some((setting) => setting.name === name)) {
      throw new DefinitionError(`${definition.id} has no setting called ${name}`);
    }
  }
  for (const setting of definition.settings) {
    const value = values[setting.name] ?? setting.default;
    if (setting.type === 'checkbox' && typeof value !== 'boolean') {
      throw new DefinitionError(`the setting ${setting.name} must be true or false`);
    }
    if (setting.type !== 'checkbox' && typeof value !== 'string') {
      throw new DefinitionError(`the setting ${setting.name} must be text`);
    }
    if (setting.options && !setting.options.includes(value as string)) {
      throw new DefinitionError(`the setting ${setting.name} has no option ${String(value)}`);
    }
    config.set(`.Config.${setting.name}`, value);
  }
  config.set('.Today.Year', String(new Date().getUTCFullYear()));
  config.set('.True', true);
  config.set('.False', false);
  return config;
}

const encodeValue = (text: string): string => encodeURIComponent(text).replaceAll('%20', '+');

const escapeJson = (text: string): string => JSON.stringify(text).slice(1, -1);

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/** Adds the inputs to the query, after any the path already has. */
function appendQuery(url: URL, form: URLSearchParams): void {
  if (form.size === 0) return;
  // Some sites don't read + as a space.
  const extra = form.toString().replaceAll('+', '%20');
  url.search = url.search ? `${url.search}&${extra}` : `?${extra}`;
}

const isBlocked = ({ path }: Request, response: HttpResponse): boolean =>
  response.headers.get('cf-mitigated') === 'challenge' ||
  (path.response === 'html' && isChallenge(decodeText(response)));

/** The text of an answer, or the error its status means. */
function checked(response: HttpResponse): string {
  const error = statusError(response);
  if (error) throw error;
  return decodeText(response);
}

/** Cloudflare's challenge page, which some sites send with a 200. */
const isChallenge = (body: string): boolean =>
  /<title>Just a moment\.\.\.<\/title>|\/cdn-cgi\/challenge-platform\//i.test(
    body.slice(0, 20_000),
  );

/** A torrent is a bencoded dictionary with an info dictionary in it. */
function looksLikeTorrent(content: Uint8Array): boolean {
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  return bytes[0] === 0x64 && bytes.at(-1) === 0x65 && bytes.includes('4:infod');
}
