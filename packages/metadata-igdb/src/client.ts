import { PluginError } from '@arrhub/contracts';
import type { CallOptions } from '@arrhub/contracts';
import type { z } from 'zod';
import { codeOf, realClock } from './clock.js';
import type { Clock } from './clock.js';
import { TwitchTokens } from './twitch.js';
import type { TwitchTokensOptions } from './twitch.js';

/** IGDB's own address. Tests give a fake's. */
export const defaultApiUrl = 'https://api.igdb.com/v4';
const timeoutMs = 15_000;
/** IGDB's documented limits: 4 requests a second, and 8 open at once. */
export const defaultRequestsPerSecond = 4;
const maxOpen = 8;
/** How long to wait after a 429 that doesn't say. */
const defaultRetryAfterSeconds = 1;

/**
 * The longest any IGDB answer is kept. Twitch's developer agreement allows caching its content for
 * 24 hours at most, and nothing longer is ever stored.
 */
export const maxCacheSeconds = 24 * 60 * 60;

/** Where the client keeps answers. It never sees the credentials or a token. */
export interface ResponseCache {
  /** Undefined when there is nothing, or it has expired. */
  get(key: string): unknown;
  set(key: string, value: object, ttlSeconds: number): void;
}

export interface IgdbClientOptions extends TwitchTokensOptions {
  /** `https://api.igdb.com/v4` unless given. */
  apiUrl?: string;
  cache?: ResponseCache;
  /** At most this many requests a second, evenly spaced. IGDB allows 4. */
  requestsPerSecond?: number;
}

const positiveInteger = (value: string | null) => {
  const number = Number(value);
  return value !== null && Number.isInteger(number) && number > 0 ? number : undefined;
};

/**
 * POSTs Apicalypse queries to IGDB and checks the answers. Requests are spaced evenly to stay under
 * IGDB's limit, no more than 8 are open at once, and after a 429 none are sent until it has passed.
 * A refused token is replaced and the request sent once more.
 */
export class IgdbClient {
  readonly #tokens: TwitchTokens;
  readonly #apiUrl: string;
  readonly #cache: ResponseCache | undefined;
  readonly #fetch: typeof fetch | undefined;
  readonly #clock: Clock;
  readonly #spacingMs: number;
  /** When the next request may go. */
  #nextAt = 0;
  /** No request goes before this, after a 429. */
  #blockedUntil = 0;
  #open = 0;
  readonly #waiting: (() => void)[] = [];

  constructor(options: IgdbClientOptions) {
    this.#tokens = new TwitchTokens(options);
    this.#apiUrl = (options.apiUrl ?? defaultApiUrl).replace(/\/+$/, '');
    this.#cache = options.cache;
    this.#fetch = options.fetch;
    this.#clock = options.clock ?? realClock;
    const perSecond = Math.max(0.1, options.requestsPerSecond ?? defaultRequestsPerSecond);
    this.#spacingMs = Math.ceil(1000 / perSecond);
  }

  /**
   * `endpoint` is a fixed name such as `games`. `body` is the Apicalypse query, built from checked
   * values only, and names the answer in the cache.
   */
  async query<T extends object>(
    endpoint: string,
    body: string,
    schema: z.ZodType<T>,
    ttlSeconds: number,
    options?: CallOptions,
  ): Promise<T> {
    options?.signal?.throwIfAborted();
    const key = `${endpoint}:${body}`;
    const cached = this.#cache?.get(key);
    if (cached !== undefined) {
      // A cached answer from an older version may no longer fit, and is then fetched again.
      const result = schema.safeParse(cached);
      if (result.success) return result.data;
    }
    const value = await this.ask(endpoint, body, schema, options);
    this.#cache?.set(key, value, Math.min(ttlSeconds, maxCacheSeconds));
    return value;
  }

  /** As `query`, but always asks IGDB and keeps nothing. */
  ask<T extends object>(
    endpoint: string,
    body: string,
    schema: z.ZodType<T>,
    options?: CallOptions,
  ): Promise<T> {
    options?.signal?.throwIfAborted();
    return this.#post(endpoint, body, schema, options?.signal);
  }

  async #post<T>(
    endpoint: string,
    body: string,
    schema: z.ZodType<T>,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    let token = await this.#tokens.token(signal);
    let response = await this.#send(endpoint, body, token, signal);
    if (response.status === 401) {
      // The token ran out early, or was revoked. Another one, once.
      await response.body?.cancel();
      this.#tokens.invalidate(token);
      token = await this.#tokens.token(signal);
      response = await this.#send(endpoint, body, token, signal);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw this.#failureOf(response);
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      signal?.throwIfAborted();
      throw new PluginError('unreachable', 'IGDB stopped answering part way');
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new PluginError('bad_response', 'IGDB sent something that is not JSON');
    }
    const result = schema.safeParse(json);
    if (result.success) return result.data;
    // Where it went wrong, for the log. Never what IGDB sent.
    const where = result.error.issues[0]?.path.join('.');
    throw new PluginError(
      'bad_response',
      `IGDB sent something unexpected${where ? ` in ${where}` : ''}`,
      {
        cause: result.error,
      },
    );
  }

  /** One request, in its turn. */
  async #send(
    endpoint: string,
    body: string,
    token: string,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    await this.#slot(signal);
    await this.#acquire();
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      return await (this.#fetch ?? fetch)(`${this.#apiUrl}/${endpoint}`, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'text/plain',
          'client-id': this.#tokens.clientId,
          authorization: `Bearer ${token}`,
        },
        body,
        signal: combined,
        redirect: 'error',
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (timeout.aborted) throw new PluginError('unreachable', 'IGDB did not answer in time');
      throw new PluginError('unreachable', `IGDB could not be reached${codeOf(error)}`);
    } finally {
      this.#release();
    }
  }

  /** Waits for a free slot. Throws at once while IGDB has asked us to wait. */
  async #slot(signal: AbortSignal | undefined) {
    const now = this.#clock.now();
    if (now < this.#blockedUntil) {
      throw new PluginError('rate_limited', 'IGDB asked us to slow down', {
        retryAfterSeconds: Math.ceil((this.#blockedUntil - now) / 1000),
      });
    }
    const at = Math.max(now, this.#nextAt);
    this.#nextAt = at + this.#spacingMs;
    await this.#clock.sleep(at - now, signal);
  }

  async #acquire() {
    if (this.#open < maxOpen) {
      this.#open += 1;
      return;
    }
    // The one releasing hands its place over, so the count stays the same.
    await new Promise<void>((resolve) => this.#waiting.push(resolve));
  }

  #release() {
    const next = this.#waiting.shift();
    if (next) next();
    else this.#open -= 1;
  }

  #failureOf(response: Response): PluginError {
    const { status } = response;
    if (status === 401 || status === 403) {
      return new PluginError('auth', 'IGDB refused the client id or token');
    }
    if (status === 404) return new PluginError('not_found', 'IGDB has no such thing');
    if (status === 429) {
      const seconds =
        positiveInteger(response.headers.get('retry-after')) ?? defaultRetryAfterSeconds;
      this.#blockedUntil = this.#clock.now() + seconds * 1000;
      return new PluginError('rate_limited', 'IGDB asked us to slow down', {
        retryAfterSeconds: seconds,
      });
    }
    const kind = status >= 500 ? 'unreachable' : 'bad_response';
    return new PluginError(kind, `IGDB answered with HTTP ${String(status)}`);
  }
}
