import { PluginError } from '@arrhub/contracts';
import type { CallOptions } from '@arrhub/contracts';
import { z } from 'zod';
import { CoverArtSchema } from './schemas.js';
import type { CoverArt } from './schemas.js';

/** MusicBrainz's web service. Tests and the end-to-end test give a fake's. */
export const defaultApiUrl = 'https://musicbrainz.org/ws/2';
/** The Cover Art Archive, which redirects to the Internet Archive for the files. */
export const defaultCoverArtUrl = 'https://coverartarchive.org';
/**
 * Who MusicBrainz should contact about this app's requests, when the configuration doesn't say:
 * the project's own page. MusicBrainz asks every app to name one in its User-Agent.
 */
export const defaultContact = 'https://github.com/Breakwell92/ArrHubV2';

/** MusicBrainz allows one request a second from each client. */
export const minIntervalMs = 1000;
const timeoutMs = 15_000;
/** Tries after a 503, which MusicBrainz sends when it, or this client, is over its limit. */
const retries = 2;
/** The longest a call waits on a Retry-After before giving up. */
const maxRetryWaitSeconds = 10;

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

export interface MusicBrainzClientOptions {
  /** MusicBrainz's web service, `https://musicbrainz.org/ws/2` unless given. */
  url?: string;
  /** The Cover Art Archive, `https://coverartarchive.org` unless given. */
  coverArtUrl?: string;
  /**
   * A URL or email address MusicBrainz can reach the person running this server at. It goes in
   * the User-Agent. The project's page unless given.
   */
  contact?: string;
  cache?: ResponseCache;
  /** For tests. */
  fetch?: typeof fetch;
  clock?: Clock;
}

export type Params = Record<string, string | number | undefined>;

/** The User-Agent MusicBrainz asks for: the app, its version and a contact. */
export const userAgentOf = (contact: string) => `ArrHub/2.0 ( ${contact} )`;

/**
 * What a contact may be: printable ASCII without parentheses, which would end the comment in the
 * User-Agent, and no space at either end.
 */
export const contactPattern =
  /^[\x21-\x27\x2a-\x7e](?:[\x20-\x27\x2a-\x7e]*[\x21-\x27\x2a-\x7e])?$/;

const checkedContact = (contact: string | undefined) => {
  const value = (contact ?? defaultContact).trim();
  if (!contactPattern.test(value)) {
    throw new RangeError('The MusicBrainz contact must be a URL or email address');
  }
  return value;
};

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

const keyOf = (path: string, params: Params) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  search.sort();
  const query = search.toString();
  return query === '' ? path : `${path}?${query}`;
};

/** Spaces one service's requests at least `interval` apart. */
class Spacer {
  #nextAt = 0;
  constructor(
    private readonly clock: Clock,
    private readonly interval: number,
  ) {}

  async wait(signal: AbortSignal | undefined) {
    const now = this.clock.now();
    const at = Math.max(now, this.#nextAt);
    this.#nextAt = at + this.interval;
    await this.clock.sleep(at - now, signal);
  }
}

interface Service {
  name: string;
  base: string;
  spacer: Spacer;
  redirect: 'error' | 'follow';
}

/**
 * GETs JSON from MusicBrainz and the Cover Art Archive, and checks the answers. Requests to each
 * are at least a second apart, and a 503 is tried again after MusicBrainz's Retry-After.
 */
export class MusicBrainzClient {
  readonly #cache: ResponseCache | undefined;
  readonly #fetch: typeof fetch | undefined;
  readonly #clock: Clock;
  readonly #userAgent: string;
  readonly #musicBrainz: Service;
  readonly #coverArt: Service;

  constructor(options: MusicBrainzClientOptions = {}) {
    this.#cache = options.cache;
    this.#fetch = options.fetch;
    this.#clock = options.clock ?? realClock;
    this.#userAgent = userAgentOf(checkedContact(options.contact));
    this.#musicBrainz = {
      name: 'MusicBrainz',
      base: (options.url ?? defaultApiUrl).replace(/\/+$/, ''),
      spacer: new Spacer(this.#clock, minIntervalMs),
      redirect: 'error',
    };
    // The Cover Art Archive has no published limit. It is asked as politely as MusicBrainz.
    this.#coverArt = {
      name: 'The Cover Art Archive',
      base: (options.coverArtUrl ?? defaultCoverArtUrl).replace(/\/+$/, ''),
      spacer: new Spacer(this.#clock, minIntervalMs),
      // It answers with a redirect to the Internet Archive.
      redirect: 'follow',
    };
  }

  /** A MusicBrainz resource, such as `release-group/<mbid>`. Throws `not_found` on a 404. */
  async get<T extends object>(
    path: string,
    params: Params,
    schema: z.ZodType<T>,
    ttlSeconds: number,
    options?: CallOptions,
  ): Promise<T> {
    options?.signal?.throwIfAborted();
    const key = keyOf(path, params);
    const cached = this.#cached(key, schema);
    if (cached !== undefined) return cached;
    const url = new URL(`${this.#musicBrainz.base}/${path}`);
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    url.searchParams.set('fmt', 'json');
    const response = await this.#request(this.#musicBrainz, url, options);
    if (response.status === 404) {
      throw new PluginError('not_found', 'MusicBrainz has no such entry');
    }
    const value = await this.#read(this.#musicBrainz, response, schema);
    this.#cache?.set(key, value, ttlSeconds);
    return value;
  }

  /** A release group's images. None when it has no cover art. */
  async coverArt(path: string, ttlSeconds: number, options?: CallOptions): Promise<CoverArt> {
    options?.signal?.throwIfAborted();
    const key = `caa:${path}`;
    const cached = this.#cached(key, CoverArtSchema);
    if (cached !== undefined) return cached;
    const url = new URL(`${this.#coverArt.base}/${path}`);
    const response = await this.#request(this.#coverArt, url, options);
    const value: CoverArt =
      response.status === 404
        ? { images: [] }
        : await this.#read(this.#coverArt, response, CoverArtSchema);
    this.#cache?.set(key, value, ttlSeconds);
    return value;
  }

  #cached<T>(key: string, schema: z.ZodType<T>): T | undefined {
    const cached = this.#cache?.get(key);
    if (cached === undefined) return undefined;
    // A cached answer from an older version may no longer fit, and is then fetched again.
    const result = schema.safeParse(cached);
    return result.success ? result.data : undefined;
  }

  /** Answers with a 2xx or a 404. Anything else throws. */
  async #request(service: Service, url: URL, options?: CallOptions): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      await service.spacer.wait(options?.signal);
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      let response: Response;
      try {
        response = await (this.#fetch ?? fetch)(url.href, {
          headers: { accept: 'application/json', 'user-agent': this.#userAgent },
          signal,
          redirect: service.redirect,
        });
      } catch (error) {
        options?.signal?.throwIfAborted();
        if (timeout.aborted) {
          throw new PluginError('unreachable', `${service.name} did not answer in time`);
        }
        throw new PluginError(
          'unreachable',
          `${service.name} could not be reached${codeOf(error)}`,
        );
      }
      if (response.ok || response.status === 404) return response;
      await response.body?.cancel();
      const { status } = response;
      if (status === 503 || status === 429) {
        const seconds = positiveInteger(response.headers.get('retry-after'));
        const wait = seconds ?? attempt + 1;
        if (attempt < retries && wait <= maxRetryWaitSeconds) {
          await this.#clock.sleep(wait * 1000, options?.signal);
          continue;
        }
        throw new PluginError('rate_limited', `${service.name} asked us to slow down`, {
          retryAfterSeconds: wait,
        });
      }
      if (status === 401 || status === 403) {
        throw new PluginError('auth', `${service.name} refused the request`);
      }
      const kind = status >= 500 ? 'unreachable' : 'bad_response';
      throw new PluginError(kind, `${service.name} answered with HTTP ${String(status)}`);
    }
  }

  async #read<T>(service: Service, response: Response, schema: z.ZodType<T>): Promise<T> {
    let json: unknown;
    try {
      json = JSON.parse(await response.text());
    } catch {
      throw new PluginError('bad_response', `${service.name} sent something that is not JSON`);
    }
    const result = schema.safeParse(json);
    if (result.success) return result.data;
    throw new PluginError('bad_response', `${service.name} sent something unexpected`);
  }
}
