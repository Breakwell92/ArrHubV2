import { PluginError, type CallOptions } from '@arrhub/contracts';
import type { z } from 'zod';

export interface SessionOptions {
  baseUrl: string;
  /** Leave both out when qBittorrent lets ArrHub in without signing in. */
  username?: string | undefined;
  password?: string | undefined;
  /** How long one request may take. Default 30 seconds. */
  timeoutMs?: number;
}

export interface ApiRequest {
  query?: Record<string, string>;
  /** Makes it a POST. */
  form?: Record<string, string | Blob>;
  /** Error statuses to return instead of throwing. */
  allow?: readonly number[];
  signal?: AbortSignal | undefined;
}

export interface ApiResponse {
  status: number;
  text: string;
}

/**
 * Signs in to the WebUI API when it has to, and sends requests. Errors never include what was sent
 * or what came back, because either can hold a password, cookie or magnet link.
 */
export class Session {
  readonly #base: URL;
  readonly #username: string;
  readonly #password: string;
  readonly #timeoutMs: number;
  #cookie: string | undefined;
  #signingIn: Promise<void> | undefined;
  #refused = false;
  #apiVersion: string | undefined;

  constructor(options: SessionOptions) {
    const base = URL.canParse(options.baseUrl) ? new URL(options.baseUrl) : undefined;
    if (!base || !/^https?:$/.test(base.protocol)) {
      throw new PluginError('bad_response', 'the qBittorrent address is not a web address');
    }
    if (base.username || base.password) {
      throw new PluginError('auth', 'the qBittorrent address must not contain a password');
    }
    base.search = '';
    base.hash = '';
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    this.#base = base;
    this.#username = options.username ?? '';
    this.#password = options.password ?? '';
    this.#timeoutMs = options.timeoutMs ?? 30_000;
  }

  /** Makes the next request sign in again, even if the password was refused before. */
  reset(): void {
    this.#forget();
    this.#refused = false;
  }

  async request(path: string, request: ApiRequest = {}): Promise<ApiResponse> {
    if (this.#cookie === undefined) await this.#signIn(request.signal);
    const cookie = this.#cookie;
    let response = await this.#send(path, request, cookie);
    // The session has expired, or qBittorrent has restarted, perhaps as another version.
    if (response.status === 403) {
      // Another call may have signed in again already.
      if (this.#cookie === cookie) this.#forget();
      if (this.#cookie === undefined) await this.#signIn(request.signal);
      response = await this.#send(path, request, this.#cookie);
    }
    if (response.status < 300 || request.allow?.includes(response.status)) return response;
    throw statusError(path, response.status);
  }

  async json<T>(path: string, schema: z.ZodType<T>, request?: ApiRequest): Promise<T> {
    return decode(path, schema, (await this.request(path, request)).text);
  }

  /** Whether the WebUI API is at least this version. */
  async isApi(major: number, minor: number, options?: CallOptions): Promise<boolean> {
    const path = 'app/webapiVersion';
    const version =
      this.#apiVersion ?? (await this.request(path, { signal: options?.signal })).text.trim();
    if (!/^\d+\.\d+/.test(version)) throw unreadable(path);
    this.#apiVersion = version;
    const [actualMajor = 0, actualMinor = 0] = version.split('.').map(Number);
    return actualMajor > major || (actualMajor === major && actualMinor >= minor);
  }

  #forget(): void {
    this.#cookie = undefined;
    this.#apiVersion = undefined;
  }

  /** Calls made together share one sign-in, so one caller giving up doesn't stop it. */
  async #signIn(signal: AbortSignal | undefined): Promise<void> {
    signal?.throwIfAborted();
    this.#signingIn ??= this.#sendSignIn().finally(() => {
      this.#signingIn = undefined;
    });
    await abortable(this.#signingIn, signal);
  }

  async #sendSignIn(): Promise<void> {
    // qBittorrent bans an address for an hour after five wrong passwords, which would lock out
    // everything else on this machine too. So don't try a refused password again until `reset`.
    if (this.#refused) throw refusedError();
    const path = 'auth/login';
    const { status, text, cookie } = await this.#send(path, {
      form: { username: this.#username, password: this.#password },
    });
    if (status === 403) {
      throw new PluginError('auth', 'qBittorrent has banned ArrHub for too many failed sign-ins');
    }
    // Up to 5.1 it answers 200 with `Fails.`, and later versions answer 401.
    if (status === 401 || text.trim() === 'Fails.') {
      this.#refused = true;
      throw refusedError();
    }
    if (status >= 300) throw statusError(path, status);
    if (cookie === undefined) {
      throw new PluginError('bad_response', 'qBittorrent did not start a session');
    }
    this.#cookie = cookie;
  }

  async #send(
    path: string,
    { query, form, signal }: ApiRequest,
    cookie?: string,
  ): Promise<ApiResponse & { cookie: string | undefined }> {
    const url = new URL(`api/v2/${path}`, this.#base);
    for (const [name, value] of Object.entries(query ?? {})) url.searchParams.set(name, value);
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    try {
      const response = await fetch(url, {
        method: form ? 'POST' : 'GET',
        headers: cookie === undefined ? {} : { cookie },
        ...(form && { body: toBody(form) }),
        // Following a redirect could send the password or cookie to another server.
        redirect: 'manual',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      return {
        status: response.status,
        text: await response.text(),
        // `SID` up to 5.1, and `QBT_SID_<port>` after. A reverse proxy may add its own.
        cookie: response.headers
          .getSetCookie()
          .map((line) => line.split(';', 1)[0] ?? '')
          .find((pair) => /^(?:QBT_)?SID\w*=./.test(pair)),
      };
    } catch (error) {
      signal?.throwIfAborted();
      if (timeout.aborted) {
        throw new PluginError('unreachable', 'qBittorrent did not answer in time');
      }
      const code = networkErrorCode(error);
      throw new PluginError('unreachable', `could not reach qBittorrent${code && ` (${code})`}`);
    }
  }
}

export function decode<T>(path: string, schema: z.ZodType<T>, text: string): T {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw unreadable(path);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw unreadable(path);
  return parsed.data;
}

function toBody(form: Record<string, string | Blob>): FormData | URLSearchParams {
  const text = new URLSearchParams();
  const body = new FormData();
  let hasFile = false;
  for (const [name, value] of Object.entries(form)) {
    if (typeof value === 'string') {
      text.set(name, value);
      body.set(name, value);
    } else {
      hasFile = true;
      body.set(name, value);
    }
  }
  return hasFile ? body : text;
}

function refusedError(): PluginError {
  return new PluginError('auth', 'qBittorrent refused the username or password');
}

function statusError(path: string, status: number): PluginError {
  if (status === 401 || status === 403) {
    return new PluginError('auth', `qBittorrent refused the request to ${path}`);
  }
  const kind = status >= 500 ? 'unreachable' : 'bad_response';
  return new PluginError(kind, `qBittorrent answered ${path} with status ${String(status)}`);
}

function unreadable(path: string): PluginError {
  return new PluginError('bad_response', `could not read qBittorrent's answer to ${path}`);
}

/** A code such as ECONNREFUSED. The rest of the error can hold the address. */
function networkErrorCode(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && /^\w+$/.test(code) ? code : '';
}

/** Rejects with the signal's reason if it aborts first. The work itself carries on. */
async function abortable(work: Promise<void>, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return work;
  const settled = new AbortController();
  const aborted = new Promise<never>((_, reject) => {
    signal.addEventListener(
      'abort',
      () => {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- it's the caller's
        reject(signal.reason);
      },
      { signal: settled.signal },
    );
  });
  try {
    await Promise.race([work, aborted]);
  } finally {
    settled.abort();
  }
}
