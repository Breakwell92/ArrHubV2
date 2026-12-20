/** Passed to every call that does network work. An aborted call rejects with `signal.reason`. */
export interface CallOptions {
  signal?: AbortSignal | undefined;
}

/**
 * - `auth`: refused until a setting changes, such as a bad key or a Cloudflare block.
 * - `rate_limited`: asked to slow down. See `retryAfterSeconds`.
 * - `unreachable`: no answer in time, a network failure, or a server error.
 * - `bad_response`: it answered with something we can't read, or rejected what we sent.
 * - `not_found`: it answered, and the thing asked for isn't there.
 */
export type PluginErrorKind =
  'auth' | 'rate_limited' | 'unreachable' | 'bad_response' | 'not_found';

/**
 * How a plugin reports a failure in the service behind it. The message can reach the web UI and the
 * AI, so never put a key, password, or a URL that may hold one in it.
 */
export class PluginError extends Error {
  override readonly name = 'PluginError';
  readonly kind: PluginErrorKind;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    kind: PluginErrorKind,
    message: string,
    options: { cause?: unknown; retryAfterSeconds?: number } = {},
  ) {
    super(message, 'cause' in options ? { cause: options.cause } : undefined);
    this.kind = kind;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}
