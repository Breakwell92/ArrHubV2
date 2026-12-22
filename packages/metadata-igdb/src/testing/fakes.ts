import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PluginError } from '@arrhub/contracts';
import type { Clock } from '../clock.js';
import type { ResponseCache } from '../client.js';

// Hand-made answers in the shapes IGDB and Twitch document. See the README.
export const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../../fixtures', `${name}.json`), 'utf8'));

/** A clock that moves only when the client sleeps, or the test moves it. */
export const fakeClock = (start = 1_000_000) => {
  let time = start;
  const sleeps: number[] = [];
  const clock: Clock = {
    now: () => time,
    sleep: (ms) => {
      sleeps.push(ms);
      time += Math.max(0, ms);
      return Promise.resolve();
    },
  };
  return {
    clock,
    sleeps,
    advance: (ms: number) => {
      time += ms;
    },
  };
};

/** A cache in memory, which keeps each entry's lifetime in `ttls` and never expires one itself. */
export const memoryCache = () => {
  const entries = new Map<string, unknown>();
  const ttls = new Map<string, number>();
  const cache: ResponseCache = {
    get: (key) => entries.get(key),
    set: (key, value, ttlSeconds) => {
      entries.set(key, structuredClone(value));
      ttls.set(key, ttlSeconds);
    },
  };
  return { cache, entries, ttls };
};

export const urlOf = (input: string | URL | Request): string =>
  input instanceof Request ? input.url : input instanceof URL ? input.href : input;

export interface Sent {
  url: string;
  headers: Headers;
  body: string;
}

/**
 * Twitch and IGDB as one fake fetch. `igdb` turns each IGDB request into an answer: a fixture name,
 * a status, the JSON, or a whole Response. Twitch hands out `token-1`, `token-2` and so on unless `twitch` says else.
 */
export const fakeServices = (
  igdb: (request: Sent, index: number) => string | number | object,
  twitch: (index: number) => string | number | object = (index) => ({
    access_token: `token-${String(index + 1)}`,
    expires_in: 5_000_000,
    token_type: 'bearer',
  }),
) => {
  const tokenRequests: Sent[] = [];
  const igdbRequests: Sent[] = [];
  const answer = (result: string | number | object) => {
    if (result instanceof Response) return result;
    if (typeof result === 'number') return Response.json({}, { status: result });
    return Response.json(typeof result === 'string' ? fixture(result) : result);
  };
  const fetch: typeof globalThis.fetch = (input, init) => {
    const url = urlOf(input);
    const sent = {
      url,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : '',
    };
    if (url.startsWith('https://id.twitch.tv/')) {
      tokenRequests.push(sent);
      return Promise.resolve(answer(twitch(tokenRequests.length - 1)));
    }
    igdbRequests.push(sent);
    return Promise.resolve(answer(igdb(sent, igdbRequests.length - 1)));
  };
  return { fetch, tokenRequests, igdbRequests };
};

export const credentials = {
  clientId: 'fake-client-id-0123456789',
  clientSecret: 'fake-client-secret-0123456789',
};

export const failureOf = async (work: Promise<unknown>): Promise<PluginError> => {
  const error: unknown = await work.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof PluginError)) {
    throw new Error(`expected a PluginError, got ${String(error)}`);
  }
  return error;
};
