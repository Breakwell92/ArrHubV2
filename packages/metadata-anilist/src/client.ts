import { PluginError } from '@arrhub/contracts';
import type { CallOptions } from '@arrhub/contracts';
import { z } from 'zod';

/** AniList's own address. Tests and the end-to-end test give a fake's. */
export const defaultApiUrl = 'https://graphql.anilist.co';
const timeoutMs = 15_000;
const minute = 60_000;
/** AniList's documented limit. It lowers it when its API is degraded, and says so in a header. */
export const defaultRequestsPerMinute = 90;

/** Where the client keeps answers. */
export interface ResponseCache {
  /** Undefined when there is nothing, or it has expired. */
  get(key: string): unknown;
  set(key: string, value: object, ttlSeconds: number): void;
}

/** The time, and a way to wait. Tests pass their own. */
export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (ms <= 0) {
        resolve();
        return;
      }
      const done = () => {
        signal?.removeEventListener('abort', aborted);
        resolve();
      };
      const timer = setTimeout(done, ms);
      const aborted = () => {
        clearTimeout(timer);
        reject(signal?.reason as Error);
      };
      signal?.addEventListener('abort', aborted, { once: true });
    }),
};

export interface AniListClientOptions {
  /** The GraphQL endpoint. `https://graphql.anilist.co` unless given. */
  url?: string;
  cache?: ResponseCache;
  /** At most this many requests a minute, evenly spaced. A lower limit from AniList wins. */
  requestsPerMinute?: number;
  /** For tests. */
  fetch?: typeof fetch;
  clock?: Clock;
}

export type Variables = Record<string, string | number | readonly string[] | undefined>;

const EnvelopeSchema = z.object({
  data: z.unknown(),
  errors: z.array(z.object({ status: z.number().nullish() })).nullish(),
});

/** The code of a network failure, such as ENOTFOUND, which says why without quoting the URL. */
const codeOf = (error: unknown): string => {
  const cause: unknown = error instanceof Error ? error.cause : undefined;
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && /^[A-Z_]+$/.test(code) ? ` (${code})` : '';
};

const positiveInteger = (value: string | null) => {
  const number = Number(value);
  return value !== null && Number.isInteger(number) && number > 0 ? number : undefined;
};

/**
 * POSTs GraphQL queries to AniList and checks the answers. Requests are spaced evenly to stay
 * under the rate limit, and after a 429 none are sent until AniList's Retry-After has passed.
 */
export class AniListClient {
  readonly #url: string;
  readonly #cache: ResponseCache | undefined;
  readonly #fetch: typeof fetch | undefined;
  readonly #clock: Clock;
  readonly #maxPerMinute: number;
  #perMinute: number;
  /** When the next request may go. */
  #nextAt = 0;
  /** No request goes before this, after a 429. */
  #blockedUntil = 0;

  constructor(options: AniListClientOptions = {}) {
    this.#url = options.url ?? defaultApiUrl;
    this.#cache = options.cache;
    this.#fetch = options.fetch;
    this.#clock = options.clock ?? realClock;
    this.#maxPerMinute = Math.max(1, options.requestsPerMinute ?? defaultRequestsPerMinute);
    this.#perMinute = this.#maxPerMinute;
  }

  /** `name` names the query in the cache key, so it must differ for each query text. */
  async query<T extends object>(
    name: string,
    query: string,
    variables: Variables,
    schema: z.ZodType<T>,
    ttlSeconds: number,
    options?: CallOptions,
  ): Promise<T> {
    options?.signal?.throwIfAborted();
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(variables)) {
      if (value !== undefined)
        params.set(key, Array.isArray(value) ? value.join('|') : String(value));
    }
    params.sort();
    const key = `${name}?${params.toString()}`;

    const cached = this.#cache?.get(key);
    if (cached !== undefined) {
      // A cached answer from an older version may no longer fit, and is then fetched again.
      const result = schema.safeParse(cached);
      if (result.success) return result.data;
    }
    const value = await this.#post(query, variables, schema, options);
    this.#cache?.set(key, value, ttlSeconds);
    return value;
  }

  /** Waits for a free slot. Throws at once while AniList has asked us to wait. */
  async #slot(signal: AbortSignal | undefined) {
    const now = this.#clock.now();
    if (now < this.#blockedUntil) {
      throw new PluginError('rate_limited', 'AniList asked us to slow down', {
        retryAfterSeconds: Math.ceil((this.#blockedUntil - now) / 1000),
      });
    }
    const at = Math.max(now, this.#nextAt);
    this.#nextAt = at + Math.ceil(minute / this.#perMinute);
    await this.#clock.sleep(at - now, signal);
  }

  #failureOf(response: Response): PluginError {
    const { status } = response;
    if (status === 404) return new PluginError('not_found', 'AniList has no such anime');
    if (status === 429) {
      // AniList's timeout is a minute when it doesn't say.
      const seconds = positiveInteger(response.headers.get('retry-after')) ?? 60;
      this.#blockedUntil = this.#clock.now() + seconds * 1000;
      return new PluginError('rate_limited', 'AniList asked us to slow down', {
        retryAfterSeconds: seconds,
      });
    }
    // AniList answers 403 when it has turned its API off, or blocked this address.
    if (status === 403) return new PluginError('unreachable', 'AniList refused the request');
    const kind = status >= 500 ? 'unreachable' : 'bad_response';
    return new PluginError(kind, `AniList answered with HTTP ${String(status)}`);
  }

  /**
   * Follows AniList's own limit while it is below ours, such as 30 when it is degraded. A complex
   * query can cost more than one request, so when none are left the next waits a minute.
   */
  #learnLimit(response: Response) {
    const limit = positiveInteger(response.headers.get('x-ratelimit-limit'));
    if (limit !== undefined) this.#perMinute = Math.min(this.#maxPerMinute, limit);
    if (response.ok && response.headers.get('x-ratelimit-remaining') === '0') {
      this.#nextAt = Math.max(this.#nextAt, this.#clock.now() + minute);
    }
  }

  async #post<T>(
    query: string,
    variables: Variables,
    schema: z.ZodType<T>,
    options?: CallOptions,
  ): Promise<T> {
    await this.#slot(options?.signal);
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let body: string;
    try {
      const response = await (this.#fetch ?? fetch)(this.#url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'user-agent': 'ArrHub',
        },
        body: JSON.stringify({ query, variables }),
        signal,
        redirect: 'error',
      });
      this.#learnLimit(response);
      if (!response.ok) throw this.#failureOf(response);
      body = await response.text();
    } catch (error) {
      options?.signal?.throwIfAborted();
      if (error instanceof PluginError) throw error;
      if (timeout.aborted) throw new PluginError('unreachable', 'AniList did not answer in time');
      throw new PluginError('unreachable', `AniList could not be reached${codeOf(error)}`);
    }
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new PluginError('bad_response', 'AniList sent something that is not JSON');
    }
    const envelope = EnvelopeSchema.safeParse(json);
    if (!envelope.success)
      throw new PluginError('bad_response', 'AniList sent something unexpected');
    // GraphQL errors can come with HTTP 200.
    const errors = envelope.data.errors ?? [];
    if (errors.some((error) => error.status === 404)) {
      throw new PluginError('not_found', 'AniList has no such anime');
    }
    if (errors.length > 0) throw new PluginError('bad_response', 'AniList rejected the query');
    const result = schema.safeParse(envelope.data.data);
    if (result.success) return result.data;
    throw new PluginError('bad_response', 'AniList sent something unexpected');
  }
}
