import { z } from 'zod';

/** OpenSubtitles' REST API. */
export const openSubtitlesUrl = 'https://api.opensubtitles.com/api/v1';
/** They allow 5 requests a second from one address. One every 250 ms stays under it. */
export const minIntervalMs = 250;
/** Tries after the first, for a 429 or a server error. */
export const maxRetries = 3;
const requestTimeoutMs = 30_000;
const maxSubtitleBytes = 5 * 1024 * 1024;

export type OpenSubtitlesProblem =
  /** The key, username or password was refused. */
  | 'unauthorized'
  /** The day's downloads are used up. `retryAt` says when they come back, if known. */
  | 'quota'
  /** Still limited after every retry. */
  | 'rate_limited'
  /** Not reachable, or answered with a server error. */
  | 'unavailable'
  /** An answer that isn't what their docs describe. */
  | 'bad_response';

/** A failure talking to OpenSubtitles. The message is safe to show, and never holds a secret. */
export class OpenSubtitlesError extends Error {
  override readonly name = 'OpenSubtitlesError';

  constructor(
    readonly problem: OpenSubtitlesProblem,
    message: string,
    readonly retryAt?: Date,
  ) {
    super(message);
  }
}

const SubtitleFileSchema = z.looseObject({
  file_id: z.number().int(),
  file_name: z.string().nullish(),
});

const SubtitleAttributesSchema = z.looseObject({
  subtitle_id: z.string().nullish(),
  language: z.string().nullish(),
  download_count: z.number().nullish(),
  hearing_impaired: z.boolean().nullish(),
  ai_translated: z.boolean().nullish(),
  machine_translated: z.boolean().nullish(),
  foreign_parts_only: z.boolean().nullish(),
  from_trusted: z.boolean().nullish(),
  moviehash_match: z.boolean().nullish(),
  ratings: z.number().nullish(),
  release: z.string().nullish(),
  files: z.array(SubtitleFileSchema).default([]),
});
export type SubtitleAttributes = z.infer<typeof SubtitleAttributesSchema>;

const SearchResponseSchema = z.looseObject({
  data: z.array(z.looseObject({ id: z.string(), attributes: SubtitleAttributesSchema })),
});

const LoginResponseSchema = z.looseObject({
  token: z.string().min(1),
  // Such as `vip-api.opensubtitles.com`, where this user's requests should go.
  base_url: z.string().nullish(),
});

const DownloadResponseSchema = z.looseObject({
  link: z.url(),
  file_name: z.string().nullish(),
  remaining: z.number().nullish(),
  reset_time_utc: z.string().nullish(),
});

const QuotaResponseSchema = z.looseObject({
  message: z.string().nullish(),
  reset_time_utc: z.string().nullish(),
});

/** One subtitle in the search results. */
export interface SubtitleResult {
  id: string;
  attributes: SubtitleAttributes;
}

/**
 * What to search by. The hash, the IMDb or TMDB id, or the title as text. For an episode, the
 * series' ids go in `parent*` with the season and episode.
 */
export interface SubtitleQuery {
  movieHash?: string;
  imdbId?: string;
  tmdbId?: string;
  parentImdbId?: string;
  parentTmdbId?: string;
  query?: string;
  year?: number;
  seasonNumber?: number;
  episodeNumber?: number;
  type?: 'movie' | 'episode';
  /** `en` unless given. */
  languages?: string;
}

export interface DownloadedSubtitle {
  content: Uint8Array;
  fileName?: string;
  /** Downloads left today, as OpenSubtitles counts them. */
  remaining?: number;
}

export interface OpenSubtitlesOptions {
  apiKey: string;
  /** Downloads need an account. Searches don't. */
  username?: string;
  password?: string;
  /** Their real API unless given, such as a fake on this computer in tests. */
  apiUrl?: string;
  /** They ask for an app name and version, such as `ArrHub v1.0.0`. */
  userAgent: string;
  fetch?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  minIntervalMs?: number;
  maxRetries?: number;
}

interface CallOptions {
  signal?: AbortSignal;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason as Error);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/** An IMDb id as they want it: the number only, without `tt` or leading zeros. */
export const imdbNumber = (id: string): string | undefined => {
  const digits = /^(?:tt)?0*(\d+)$/i.exec(id.trim())?.[1];
  return digits;
};

/**
 * The search's query string. They ask for the parameters in alphabetical order and in lower case,
 * and redirect any other order, which costs a request.
 */
export const searchParameters = (query: SubtitleQuery): string => {
  const entries: [string, string | number | undefined][] = [
    ['episode_number', query.episodeNumber],
    ['imdb_id', query.imdbId && imdbNumber(query.imdbId)],
    ['languages', (query.languages ?? 'en').toLowerCase()],
    ['moviehash', query.movieHash?.toLowerCase()],
    ['parent_imdb_id', query.parentImdbId && imdbNumber(query.parentImdbId)],
    ['parent_tmdb_id', query.parentTmdbId],
    ['query', query.query?.toLowerCase()],
    ['season_number', query.seasonNumber],
    ['tmdb_id', query.tmdbId],
    ['type', query.type],
    ['year', query.year],
  ];
  const search = new URLSearchParams();
  for (const [name, value] of entries.sort(([a], [b]) => a.localeCompare(b))) {
    if (value !== undefined && value !== '') search.append(name, String(value));
  }
  return search.toString();
};

const dateOf = (value: string | null | undefined): Date | undefined => {
  if (!value) return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : new Date(time);
};

/** How long a 429 asks to wait: Retry-After, or their own reset header, in seconds. */
const waitOf = (response: Response): number | undefined => {
  for (const name of ['retry-after', 'ratelimit-reset', 'x-ratelimit-reset']) {
    const value = Number(response.headers.get(name));
    if (Number.isFinite(value) && value > 0) return Math.min(value, 60) * 1000;
  }
  return undefined;
};

/**
 * The OpenSubtitles REST API: search, sign in and download. Requests go one at a time, at most one
 * every 250 ms. A 429 waits as long as it asks, and a server error a little longer each time.
 */
export class OpenSubtitlesClient {
  readonly #options: OpenSubtitlesOptions;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly #now: () => number;
  #apiUrl: string;
  #token: string | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #lastRequestAt = -Infinity;

  constructor(options: OpenSubtitlesOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#sleep = options.sleep ?? defaultSleep;
    this.#now = options.now ?? Date.now;
    this.#apiUrl = (options.apiUrl ?? openSubtitlesUrl).replace(/\/+$/, '');
  }

  /** Whether downloads can be made: they need a username and password. */
  get canDownload(): boolean {
    return this.#options.username !== undefined && this.#options.password !== undefined;
  }

  async search(query: SubtitleQuery, options: CallOptions = {}): Promise<SubtitleResult[]> {
    const response = await this.#request(`/subtitles?${searchParameters(query)}`, {}, options);
    const parsed = SearchResponseSchema.safeParse(await this.#json(response));
    if (!parsed.success) {
      throw new OpenSubtitlesError('bad_response', 'OpenSubtitles answered a search oddly');
    }
    return parsed.data.data;
  }

  /** Downloads one file of a subtitle, by its `file_id`. Signs in first, if not yet. */
  async download(fileId: number, options: CallOptions = {}): Promise<DownloadedSubtitle> {
    const answer = await this.#withLogin(
      (token) =>
        this.#request(
          '/download',
          {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ file_id: fileId }),
          },
          options,
        ),
      options,
    );
    const parsed = DownloadResponseSchema.safeParse(await this.#json(answer));
    if (!parsed.success) {
      throw new OpenSubtitlesError('bad_response', 'OpenSubtitles answered a download oddly');
    }
    const { link, file_name: fileName, remaining } = parsed.data;
    // The link is to their file server, which has its own limits; it is not the API.
    const file = await this.#send(link, {}, options, false);
    if (!file.ok) {
      throw new OpenSubtitlesError(
        'unavailable',
        `The subtitle file could not be fetched (HTTP ${String(file.status)})`,
      );
    }
    const content = new Uint8Array(await file.arrayBuffer());
    if (content.length === 0 || content.length > maxSubtitleBytes) {
      throw new OpenSubtitlesError('bad_response', 'The subtitle file was empty or too big');
    }
    return {
      content,
      ...(fileName && { fileName }),
      ...(typeof remaining === 'number' && { remaining }),
    };
  }

  async #withLogin(
    send: (token: string) => Promise<Response>,
    options: CallOptions,
  ): Promise<Response> {
    const token = this.#token ?? (await this.#login(options));
    try {
      return await send(token);
    } catch (error) {
      // A token they no longer accept: sign in again, once.
      if (!(error instanceof OpenSubtitlesError) || error.problem !== 'unauthorized') throw error;
      this.#token = undefined;
      return send(await this.#login(options));
    }
  }

  async #login(options: CallOptions): Promise<string> {
    const { username, password } = this.#options;
    if (username === undefined || password === undefined) {
      throw new OpenSubtitlesError(
        'unauthorized',
        'Downloads from OpenSubtitles need a username and password',
      );
    }
    const response = await this.#request(
      '/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
      },
      options,
    );
    const parsed = LoginResponseSchema.safeParse(await this.#json(response));
    if (!parsed.success) {
      throw new OpenSubtitlesError('bad_response', 'OpenSubtitles answered the sign-in oddly');
    }
    // Their own API may send a user elsewhere, such as VIP users. A fake given in its place isn't.
    const host = parsed.data.base_url;
    if (this.#options.apiUrl === undefined && host && /^[a-z0-9.-]+$/i.test(host)) {
      this.#apiUrl = `https://${host}/api/v1`;
    }
    this.#token = parsed.data.token;
    return parsed.data.token;
  }

  async #json(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new OpenSubtitlesError(
        'bad_response',
        'OpenSubtitles answered with something not JSON',
      );
    }
  }

  /** An API request, one at a time, retried after a 429 or a server error. */
  async #request(path: string, init: RequestInit, options: CallOptions): Promise<Response> {
    const retries = this.#options.maxRetries ?? maxRetries;
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.#send(`${this.#apiUrl}${path}`, init, options);
      if (response.ok) return response;
      const last = attempt >= retries;
      if (response.status === 429) {
        if (last) {
          throw new OpenSubtitlesError('rate_limited', 'OpenSubtitles is limiting requests');
        }
        await this.#sleep(waitOf(response) ?? 1000 * 2 ** attempt, options.signal);
        continue;
      }
      if (response.status >= 500) {
        if (last) {
          throw new OpenSubtitlesError(
            'unavailable',
            `OpenSubtitles had a problem (HTTP ${String(response.status)})`,
          );
        }
        await this.#sleep(1000 * 2 ** attempt, options.signal);
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw new OpenSubtitlesError(
          'unauthorized',
          'OpenSubtitles refused the key, username or password',
        );
      }
      // Their answer when the day's downloads are used up.
      if (response.status === 406 && path === '/download') {
        const body = QuotaResponseSchema.safeParse(await response.json().catch(() => undefined));
        throw new OpenSubtitlesError(
          'quota',
          'The OpenSubtitles downloads for today are used up',
          dateOf(body.success ? body.data.reset_time_utc : undefined),
        );
      }
      throw new OpenSubtitlesError(
        'bad_response',
        `OpenSubtitles refused the request (HTTP ${String(response.status)})`,
      );
    }
  }

  /** Waits its turn, and for the gap since the last request, then sends. The file link too. */
  #send(url: string, init: RequestInit, options: CallOptions, api = true): Promise<Response> {
    const turn = this.#queue.then(async () => {
      const gap =
        (this.#options.minIntervalMs ?? minIntervalMs) - (this.#now() - this.#lastRequestAt);
      if (gap > 0) await this.#sleep(gap, options.signal);
      this.#lastRequestAt = this.#now();
      const signals = [AbortSignal.timeout(requestTimeoutMs), options.signal].filter(
        (signal) => signal !== undefined,
      );
      try {
        return await this.#fetch(url, {
          ...init,
          headers: {
            ...(init.headers as Record<string, string> | undefined),
            'user-agent': this.#options.userAgent,
            // Only their API gets the key.
            ...(api && { accept: 'application/json', 'api-key': this.#options.apiKey }),
          },
          signal: AbortSignal.any(signals),
        });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        throw new OpenSubtitlesError('unavailable', 'OpenSubtitles could not be reached');
      }
    });
    // The next request waits for this one, but not for it to succeed.
    this.#queue = turn.catch(() => undefined);
    return turn;
  }
}
