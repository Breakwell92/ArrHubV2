import { PluginError } from '@arrhub/contracts';
import type { CallOptions } from '@arrhub/contracts';
import type { z } from 'zod';

/** TMDB's own addresses. Tests and the end-to-end test give a fake's. */
export const defaultApiUrl = 'https://api.themoviedb.org/3';
export const defaultImageUrl = 'https://image.tmdb.org/t/p/';
const timeoutMs = 15_000;

/** Where the provider keeps answers. It never sees the credential. */
export interface ResponseCache {
  /** Undefined when there is nothing, or it has expired. */
  get(key: string): unknown;
  set(key: string, value: object, ttlSeconds: number): void;
}

export interface TmdbClientOptions {
  /** A v4 API Read Access Token, or a v3 API key. */
  credential: string;
  /** `https://api.themoviedb.org/3` unless given. */
  apiUrl?: string;
  /** Titles and overviews come in this language. `en-US` unless given. */
  language?: string;
  cache?: ResponseCache;
  /** For tests. */
  fetch?: typeof fetch;
}

export type Query = Record<string, string | number | undefined>;

/** The code of a network failure, such as ENOTFOUND, which says why without quoting the URL. */
const codeOf = (error: unknown): string => {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && /^[A-Z_]+$/.test(code) ? ` (${code})` : '';
};

const failureOf = (response: Response): PluginError => {
  const { status } = response;
  if (status === 401 || status === 403) return new PluginError('auth', 'TMDB refused the key');
  if (status === 404) return new PluginError('not_found', 'TMDB has no such title');
  if (status === 429) {
    const seconds = Number(response.headers.get('retry-after'));
    return new PluginError('rate_limited', 'TMDB asked us to slow down', {
      ...(Number.isInteger(seconds) && seconds > 0 && { retryAfterSeconds: seconds }),
    });
  }
  const kind = status >= 500 ? 'unreachable' : 'bad_response';
  return new PluginError(kind, `TMDB answered with HTTP ${String(status)}`);
};

/**
 * GETs from TMDB and checks the answer. The credential only ever goes into the request itself: never
 * into an error, a cache key or a cached value. Errors carry no cause that could quote it.
 */
export class TmdbClient {
  readonly #credential: string;
  readonly #apiUrl: string;
  readonly #language: string;
  readonly #cache: ResponseCache | undefined;
  readonly #fetch: typeof fetch | undefined;

  constructor(options: TmdbClientOptions) {
    this.#credential = options.credential.trim();
    this.#apiUrl = (options.apiUrl ?? defaultApiUrl).replace(/\/+$/, '');
    this.#language = options.language ?? 'en-US';
    this.#cache = options.cache;
    this.#fetch = options.fetch;
  }

  /** `path` must be built from checked ids only, such as `/movie/11`. */
  async get<T extends object>(
    path: string,
    query: Query,
    schema: z.ZodType<T>,
    ttlSeconds: number,
    options?: CallOptions,
  ): Promise<T> {
    options?.signal?.throwIfAborted();
    const params = new URLSearchParams({ language: this.#language });
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined) params.set(name, String(value));
    }
    params.sort();
    const key = `${path}?${params.toString()}`;

    const cached = this.#cache?.get(key);
    if (cached !== undefined) {
      // A cached answer from an older version may no longer fit, and is then fetched again.
      const result = schema.safeParse(cached);
      if (result.success) return result.data;
    }
    const value = await this.#fetchJson(path, params, schema, options);
    this.#cache?.set(key, value, ttlSeconds);
    return value;
  }

  async #fetchJson<T>(
    path: string,
    params: URLSearchParams,
    schema: z.ZodType<T>,
    options?: CallOptions,
  ): Promise<T> {
    // A character that can't go in a header would make fetch throw an error that quotes it.
    if (!/^[\x21-\x7e]+$/.test(this.#credential)) {
      throw new PluginError('auth', 'The TMDB key has characters a key never has');
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    const url = new URL(`${this.#apiUrl}${path}`);
    url.search = params.toString();
    // A v3 key is 32 hex digits and goes in the query. Anything else is a v4 token.
    if (/^[0-9a-f]{32}$/i.test(this.#credential)) url.searchParams.set('api_key', this.#credential);
    else headers.authorization = `Bearer ${this.#credential}`;

    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let body: string;
    try {
      const response = await (this.#fetch ?? fetch)(url, { headers, signal, redirect: 'error' });
      if (!response.ok) throw failureOf(response);
      body = await response.text();
    } catch (error) {
      options?.signal?.throwIfAborted();
      if (error instanceof PluginError) throw error;
      if (timeout.aborted) throw new PluginError('unreachable', 'TMDB did not answer in time');
      throw new PluginError('unreachable', `TMDB could not be reached${codeOf(error)}`);
    }
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new PluginError('bad_response', 'TMDB sent something that is not JSON');
    }
    const result = schema.safeParse(json);
    if (result.success) return result.data;
    throw new PluginError('bad_response', 'TMDB sent something unexpected', {
      cause: result.error,
    });
  }
}
