import { PluginError, type CallOptions } from '@arrhub/contracts';
import type { HttpResponse } from '../torznab/http.js';
import { RateLimiter } from '../torznab/rate-limiter.js';

export interface PostSettings {
  minIntervalMs: number;
  timeoutMs: number;
  maxBytes?: number | undefined;
  /** More headers for each request, such as a Cloudflare clearance. */
  headersFor?: ((url: URL) => Record<string, string> | undefined) | undefined;
}

/**
 * POST requests, which `HttpClient` doesn't make, with the same limits. Redirects are refused, as
 * a body can't safely follow one. Errors carry no URL, server text or `cause`.
 */
export class PostClient {
  readonly #limiter: RateLimiter;
  readonly #timeoutMs: number;
  readonly #maxBytes: number;
  readonly #headersFor: PostSettings['headersFor'];

  constructor({ minIntervalMs, timeoutMs, maxBytes, headersFor }: PostSettings) {
    this.#headersFor = headersFor;
    this.#limiter = new RateLimiter(minIntervalMs);
    this.#timeoutMs = timeoutMs;
    this.#maxBytes = maxBytes ?? 10 * 1024 * 1024;
  }

  /** Resolves with any status but a redirect. See `statusError`. */
  async post(
    url: string,
    body: string,
    contentType: string,
    { signal }: CallOptions = {},
  ): Promise<HttpResponse> {
    signal?.throwIfAborted();
    await this.#limiter.wait(signal);
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'user-agent': 'ArrHub',
          ...this.#headersFor?.(new URL(url)),
          'content-type': contentType,
        },
        body,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        redirect: 'manual',
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        throw new PluginError('bad_response', 'the indexer redirected a search it should answer');
      }
      return {
        status: response.status,
        headers: response.headers,
        body: await readBody(response, this.#maxBytes),
      };
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof PluginError) throw error;
      const reason = timeout.aborted ? 'it took too long' : failureCode(error);
      throw new PluginError('unreachable', `could not reach the indexer: ${reason}`);
    }
  }
}

async function readBody(response: Response, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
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
