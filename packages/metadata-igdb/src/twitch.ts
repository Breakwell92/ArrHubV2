import { PluginError } from '@arrhub/contracts';
import { z } from 'zod';
import { codeOf, isPrintable, realClock } from './clock.js';
import type { Clock } from './clock.js';

/** Twitch's token address. IGDB signs in through Twitch. Tests give a fake's. */
export const defaultTokenUrl = 'https://id.twitch.tv/oauth2/token';
const timeoutMs = 15_000;
/** A token is replaced this long before it runs out, or at half its life if that is sooner. */
const refreshMarginSeconds = 5 * 60;

export interface TwitchCredentials {
  /** The client id of an application registered in the Twitch developer console. */
  clientId: string;
  clientSecret: string;
}

export interface TwitchTokensOptions extends TwitchCredentials {
  /** `https://id.twitch.tv/oauth2/token` unless given. */
  tokenUrl?: string;
  /** For tests. */
  fetch?: typeof fetch;
  clock?: Clock;
}

const TokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  token_type: z.string().optional(),
});

/**
 * App access tokens from Twitch's client-credentials grant. One is fetched when first needed, kept
 * in memory only, and replaced shortly before it runs out or when IGDB refuses it. Callers at the
 * same time share one request. Neither the secret nor a token goes into an error.
 */
export class TwitchTokens {
  readonly clientId: string;
  readonly #clientSecret: string;
  readonly #tokenUrl: string;
  readonly #fetch: typeof fetch | undefined;
  readonly #clock: Clock;
  #current: { token: string; refreshAt: number } | undefined;
  #pending: Promise<string> | undefined;

  constructor(options: TwitchTokensOptions) {
    this.clientId = options.clientId.trim();
    this.#clientSecret = options.clientSecret.trim();
    this.#tokenUrl = options.tokenUrl ?? defaultTokenUrl;
    this.#fetch = options.fetch;
    this.#clock = options.clock ?? realClock;
  }

  /** A token that is still good, fetching a new one if needed. */
  async token(signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    const current = this.#current;
    if (current && this.#clock.now() < current.refreshAt) return current.token;
    // One caller giving up must not fail the others, so the shared request has only its timeout.
    this.#pending ??= this.#fetchToken().finally(() => {
      this.#pending = undefined;
    });
    const token = await this.#pending;
    signal?.throwIfAborted();
    return token;
  }

  /** IGDB refused this token. The next call fetches another, unless that already happened. */
  invalidate(token: string): void {
    if (this.#current?.token === token) this.#current = undefined;
  }

  async #fetchToken(): Promise<string> {
    if (!isPrintable(this.clientId) || !isPrintable(this.#clientSecret)) {
      throw new PluginError('auth', 'The IGDB client id or secret has characters they never have');
    }
    // In the body, not the query string IGDB's docs show, where proxies and logs could see it.
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.#clientSecret,
      grant_type: 'client_credentials',
    });
    const timeout = AbortSignal.timeout(timeoutMs);
    let text: string;
    try {
      const response = await (this.#fetch ?? fetch)(this.#tokenUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: timeout,
        redirect: 'error',
      });
      if (!response.ok) throw failureOf(response.status);
      text = await response.text();
    } catch (error) {
      if (error instanceof PluginError) throw error;
      if (timeout.aborted) throw new PluginError('unreachable', 'Twitch did not answer in time');
      throw new PluginError('unreachable', `Twitch could not be reached${codeOf(error)}`);
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new PluginError('bad_response', 'Twitch sent something that is not JSON');
    }
    const result = TokenSchema.safeParse(json);
    if (!result.success) throw new PluginError('bad_response', 'Twitch sent something unexpected');
    const { access_token: token, expires_in: seconds } = result.data;
    const margin = Math.min(refreshMarginSeconds, seconds / 2);
    this.#current = { token, refreshAt: this.#clock.now() + (seconds - margin) * 1000 };
    return token;
  }
}

const failureOf = (status: number): PluginError => {
  // Twitch answers 400 for an unknown client id and 403 for a wrong secret.
  if (status === 400 || status === 401 || status === 403) {
    return new PluginError('auth', 'Twitch refused the IGDB client id or secret');
  }
  if (status === 429) return new PluginError('rate_limited', 'Twitch asked us to slow down');
  const kind = status >= 500 ? 'unreachable' : 'bad_response';
  return new PluginError(kind, `Twitch answered with HTTP ${String(status)}`);
};
