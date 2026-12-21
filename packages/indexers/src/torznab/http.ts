import { PluginError, type CallOptions } from '@arrhub/contracts';
import { RateLimiter } from './rate-limiter.js';
import { decode, includesSecret, secretsIn } from './secrets.js';

const maxRedirects = 5;

export interface HttpSettings {
  /** Never sent to another host, even when a redirect asks for it. */
  secrets?: readonly string[] | undefined;
  /** The least time between two requests. */
  minIntervalMs?: number | undefined;
  /** For one request and its redirects. The wait for the rate limit doesn't count. */
  timeoutMs?: number | undefined;
  /** The largest answer to accept, after decompression. */
  maxBytes?: number | undefined;
  /** More headers for each request and redirect, such as a Cloudflare clearance. */
  headersFor?: ((url: URL) => Record<string, string> | undefined) | undefined;
}

export interface HttpResponse {
  status: number;
  headers: Headers;
  body: Uint8Array;
  /** Set instead of a body when the request was redirected to a magnet link. */
  magnetUri?: string;
}

/**
 * GET requests to one indexer, with its rate limit. Errors carry no URL, server text or `cause`,
 * because any of them can hold a key and they end up in logs.
 */
export class HttpClient {
  readonly #secrets: readonly string[];
  readonly #timeoutMs: number;
  readonly #maxBytes: number;
  readonly #limiter: RateLimiter;
  readonly #headersFor: HttpSettings['headersFor'];

  constructor(settings: HttpSettings = {}) {
    this.#headersFor = settings.headersFor;
    this.#secrets = settings.secrets ?? [];
    this.#timeoutMs = settings.timeoutMs ?? 30_000;
    this.#maxBytes = settings.maxBytes ?? 10 * 1024 * 1024;
    this.#limiter = new RateLimiter(settings.minIntervalMs ?? 2000);
  }

  /** Resolves with any status. See `statusError`. */
  async get(url: string, { signal }: CallOptions = {}): Promise<HttpResponse> {
    signal?.throwIfAborted();
    if (!isWebUrl(url)) throw new PluginError('bad_response', 'the link is not a web link');
    await this.#limiter.wait(signal);
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    try {
      return await this.#follow(url, signal ? AbortSignal.any([signal, timeout]) : timeout);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof PluginError) throw error;
      const reason = timeout.aborted ? 'it took too long' : failureCode(error);
      throw new PluginError('unreachable', `could not reach the indexer: ${reason}`);
    }
  }

  async #follow(start: string, signal: AbortSignal): Promise<HttpResponse> {
    const secrets = [...this.#secrets, ...secretsIn(start)];
    let url = new URL(start);
    for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
      const response = await send(url, signal, this.#headersFor?.(url));
      const { status, headers } = response;
      if (![301, 302, 303, 307, 308].includes(status)) {
        return { status, headers, body: await readBody(response, this.#maxBytes) };
      }
      await response.body?.cancel();
      const location = headers.get('location') ?? '';
      if (isMagnet(location)) {
        return { status, headers, body: new Uint8Array(), magnetUri: location };
      }
      url = nextUrl(url, location, secrets);
    }
    throw new PluginError('bad_response', 'the indexer redirected too many times');
  }
}

export const isMagnet = (url: string): boolean => /^magnet:\?/i.test(url);

export const isWebUrl = (url: string): boolean => /^https?:\/\//i.test(url) && URL.canParse(url);

/** What a failed status means, or undefined when it is a success. */
export function statusError({ status, headers }: HttpResponse): PluginError | undefined {
  if (status >= 200 && status < 300) return undefined;
  const retryAfterSeconds = parseRetryAfter(headers.get('retry-after'));
  const options = retryAfterSeconds === undefined ? {} : { retryAfterSeconds };
  if (headers.get('cf-mitigated') === 'challenge') {
    return new PluginError('auth', 'Cloudflare blocked the request');
  }
  if (status === 401 || status === 403) {
    return new PluginError('auth', `the indexer refused access (HTTP ${String(status)})`);
  }
  if (status === 429) {
    return new PluginError('rate_limited', 'the indexer asked us to slow down', options);
  }
  if (status === 404 || status === 410) {
    return new PluginError('not_found', `the indexer has no such page (HTTP ${String(status)})`);
  }
  const kind = status >= 500 || status === 408 ? 'unreachable' : 'bad_response';
  return new PluginError(kind, `the indexer answered with HTTP ${String(status)}`, options);
}

/** Text in the encoding the header or the document names, or UTF-8. */
export function decodeText({ headers, body }: HttpResponse): string {
  const start = new TextDecoder('latin1').decode(body.subarray(0, 1024));
  const named = /(?:charset|encoding)\s*=\s*["']?([\w-]+)/i;
  const label = (named.exec(headers.get('content-type') ?? '') ?? named.exec(start))?.[1];
  try {
    return new TextDecoder(label).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

function send(url: URL, signal: AbortSignal, extra?: Record<string, string>): Promise<Response> {
  const target = new URL(url);
  const headers = new Headers({ 'user-agent': 'ArrHub', ...extra });
  // fetch refuses a URL with a username or password in it.
  if (url.username || url.password) {
    const login = `${decode(url.username)}:${decode(url.password)}`;
    headers.set('authorization', `Basic ${Buffer.from(login).toString('base64')}`);
    target.username = '';
    target.password = '';
  }
  return fetch(target, { headers, signal, redirect: 'manual' });
}

/**
 * A redirect often repeats the whole query, so one to another host could hand it our key. The same
 * host over https is fine, and so is another host when no key goes with it.
 */
function nextUrl(from: URL, location: string, secrets: readonly string[]): URL {
  if (location === '' || !URL.canParse(location, from.href)) {
    throw new PluginError('bad_response', 'the indexer sent a redirect that leads nowhere');
  }
  const to = new URL(location, from);
  if (to.protocol !== 'https:' && to.protocol !== from.protocol) {
    throw new PluginError('bad_response', 'the indexer redirected to an insecure or unknown link');
  }
  const isUpgrade = to.hostname === from.hostname && to.protocol !== from.protocol;
  if (to.origin !== from.origin && !isUpgrade && includesSecret(to.href, secrets)) {
    throw new PluginError(
      'bad_response',
      'the indexer redirected to another host with a key in the link. Check its address',
    );
  }
  return to;
}

async function readBody(response: Response, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the download.
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new PluginError('bad_response', 'the answer is too large');
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** A code such as ENOTFOUND. The message itself can hold the URL. */
function failureCode(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && /^\w+$/.test(code) ? code : 'the connection failed';
}

/** Seconds, or a date. */
function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}
