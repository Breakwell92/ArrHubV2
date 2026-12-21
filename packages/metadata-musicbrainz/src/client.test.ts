import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PluginError } from '@arrhub/contracts';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MusicBrainzClient, userAgentOf } from './client.js';
import type { Clock, ResponseCache } from './client.js';
import { ReleaseGroupSchema } from './schemas.js';

// Answers recorded from musicbrainz.org and coverartarchive.org, trimmed. See the README.
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, '../fixtures', `${name}.json`), 'utf8'));

const okComputer = 'b1392450-e666-3926-a536-22c65f834433';

const answering = (...responses: (() => Response)[]) => {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    requests.push({ url, init });
    const next = responses[Math.min(requests.length, responses.length) - 1];
    if (!next) throw new Error('no response');
    return Promise.resolve(next());
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, requests };
};

const json = (body: unknown, init?: ResponseInit) => () => Response.json(body, init);

/** A clock that moves only when the client sleeps. */
const fakeClock = (start = 1_000_000) => {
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
  return { clock, sleeps, advance: (ms: number) => (time += ms) };
};

const memoryCache = () => {
  const entries = new Map<string, unknown>();
  const cache: ResponseCache = {
    get: (key) => entries.get(key),
    set: (key, value) => entries.set(key, structuredClone(value)),
  };
  return { cache, entries };
};

const failureOf = async (work: Promise<unknown>): Promise<PluginError> => {
  const error: unknown = await work.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof PluginError)) {
    throw new Error(`expected a PluginError, got ${String(error)}`);
  }
  return error;
};

const lookup = (client: MusicBrainzClient) =>
  client.get(`release-group/${okComputer}`, { inc: 'artist-credits' }, ReleaseGroupSchema, 60);

describe('MusicBrainzClient', () => {
  it('GETs JSON with a User-Agent that names the contact', async () => {
    const { fetch, requests } = answering(json(fixture('release-group-b1392450')));
    const client = new MusicBrainzClient({
      fetch,
      clock: fakeClock().clock,
      contact: 'https://example.org/arrhub',
    });
    await expect(lookup(client)).resolves.toMatchObject({ id: okComputer, title: 'OK Computer' });
    const [request] = requests;
    const url = new URL(request?.url ?? '');
    expect(url.origin + url.pathname).toBe(
      `https://musicbrainz.org/ws/2/release-group/${okComputer}`,
    );
    expect(url.searchParams.get('inc')).toBe('artist-credits');
    expect(url.searchParams.get('fmt')).toBe('json');
    expect(request?.init?.redirect).toBe('error');
    const headers = new Headers(request?.init?.headers);
    expect(headers.get('user-agent')).toBe('ArrHub/2.0 ( https://example.org/arrhub )');
    expect(headers.get('accept')).toBe('application/json');
  });

  it("names the project's page when no contact is configured", async () => {
    const { fetch, requests } = answering(json(fixture('release-group-b1392450')));
    await lookup(new MusicBrainzClient({ fetch, clock: fakeClock().clock }));
    expect(new Headers(requests[0]?.init?.headers).get('user-agent')).toBe(
      userAgentOf('https://github.com/Breakwell92/ArrHubV2'),
    );
  });

  it('refuses a contact that would break the header', () => {
    for (const contact of ['', 'a)b', 'line\nbreak', 'naïve@example.org']) {
      expect(() => new MusicBrainzClient({ contact })).toThrow(RangeError);
    }
    expect(() => new MusicBrainzClient({ contact: ' ops@example.org ' })).not.toThrow();
  });

  it('uses the configured addresses', async () => {
    const { fetch, requests } = answering(
      json(fixture('release-group-b1392450')),
      json(fixture('cover-art-b1392450')),
    );
    const client = new MusicBrainzClient({
      fetch,
      clock: fakeClock().clock,
      url: 'http://127.0.0.1:4580/ws/2/',
      coverArtUrl: 'http://127.0.0.1:4581',
    });
    await lookup(client);
    await client.coverArt(`release-group/${okComputer}`, 60);
    expect(requests[0]?.url).toMatch(/^http:\/\/127\.0\.0\.1:4580\/ws\/2\/release-group\//);
    expect(requests[1]?.url).toBe(`http://127.0.0.1:4581/release-group/${okComputer}`);
    // The Cover Art Archive redirects to the Internet Archive.
    expect(requests[1]?.init?.redirect).toBe('follow');
  });

  it('spaces requests a second apart', async () => {
    const { fetch } = answering(json(fixture('release-group-b1392450')));
    const { clock, sleeps } = fakeClock();
    const client = new MusicBrainzClient({ fetch, clock });
    const schema = z.object({ id: z.string() });
    await client.get('release-group/a', {}, schema, 60);
    await client.get('release-group/b', {}, schema, 60);
    await client.get('release-group/c', {}, schema, 60);
    expect(sleeps).toEqual([0, 1000, 1000]);
  });

  it('spaces requests that start together', async () => {
    const { fetch } = answering(json(fixture('release-group-b1392450')));
    // Time stands still, as when all three are asked for at once.
    const sleeps: number[] = [];
    const clock: Clock = {
      now: () => 0,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    };
    const client = new MusicBrainzClient({ fetch, clock });
    const schema = z.object({ id: z.string() });
    await Promise.all(['a', 'b', 'c'].map((id) => client.get(`artist/${id}`, {}, schema, 60)));
    expect(sleeps).toEqual([0, 1000, 2000]);
  });

  it('caches answers, keeping only the fields it reads', async () => {
    const { fetch } = answering(json(fixture('release-group-b1392450')));
    const { cache, entries } = memoryCache();
    const client = new MusicBrainzClient({ fetch, clock: fakeClock().clock, cache });
    await lookup(client);
    await lookup(client);
    expect(fetch).toHaveBeenCalledTimes(1);
    const key = `release-group/${okComputer}?inc=artist-credits`;
    expect(entries.get(key)).toMatchObject({ id: okComputer, title: 'OK Computer' });
    expect(JSON.stringify(entries.get(key))).not.toContain('sort-name');
  });

  it('fetches again when a cached answer no longer fits', async () => {
    const { fetch } = answering(json(fixture('release-group-b1392450')));
    const { cache, entries } = memoryCache();
    entries.set(`release-group/${okComputer}?inc=artist-credits`, { stale: true });
    await lookup(new MusicBrainzClient({ fetch, clock: fakeClock().clock, cache }));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('says not_found on a 404', async () => {
    const { fetch } = answering(json(fixture('not-found'), { status: 404 }));
    const error = await failureOf(
      lookup(new MusicBrainzClient({ fetch, clock: fakeClock().clock })),
    );
    expect(error.kind).toBe('not_found');
  });

  it("tries again after a 503, waiting MusicBrainz's Retry-After", async () => {
    const { fetch } = answering(
      json(fixture('busy'), { status: 503, headers: { 'retry-after': '3' } }),
      json(fixture('release-group-b1392450')),
    );
    const { clock, sleeps } = fakeClock();
    await expect(lookup(new MusicBrainzClient({ fetch, clock }))).resolves.toMatchObject({
      id: okComputer,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([0, 3000, 0]);
  });

  it('gives up with rate_limited after three 503s', async () => {
    const { fetch } = answering(json(fixture('busy'), { status: 503 }));
    const error = await failureOf(
      lookup(new MusicBrainzClient({ fetch, clock: fakeClock().clock })),
    );
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(error.kind).toBe('rate_limited');
    expect(error.retryAfterSeconds).toBe(3);
  });

  it('does not wait out a long Retry-After', async () => {
    const { fetch } = answering(
      json(fixture('busy'), { status: 503, headers: { 'retry-after': '120' } }),
    );
    const error = await failureOf(
      lookup(new MusicBrainzClient({ fetch, clock: fakeClock().clock })),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(error).toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 120 });
  });

  it.each([
    [400, 'bad_response'],
    [403, 'auth'],
    [500, 'unreachable'],
  ] as const)('turns HTTP %i into %s', async (status, kind) => {
    const { fetch } = answering(json({ error: 'x' }, { status }));
    const error = await failureOf(
      lookup(new MusicBrainzClient({ fetch, clock: fakeClock().clock })),
    );
    expect(error.kind).toBe(kind);
  });

  it('says bad_response for an answer it cannot read', async () => {
    const notJson = answering(() => new Response('<html>', { status: 200 }));
    const wrong = answering(json({ id: 'not-an-mbid' }));
    for (const { fetch } of [notJson, wrong]) {
      const error = await failureOf(
        lookup(new MusicBrainzClient({ fetch, clock: fakeClock().clock })),
      );
      expect(error.kind).toBe('bad_response');
    }
  });

  it('says unreachable without quoting the address', async () => {
    const fetch = vi.fn(() =>
      Promise.reject(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }),
        }),
      ),
    );
    const client = new MusicBrainzClient({
      fetch: fetch as unknown as typeof globalThis.fetch,
      clock: fakeClock().clock,
    });
    const error = await failureOf(lookup(client));
    expect(error.kind).toBe('unreachable');
    expect(error.message).toBe('MusicBrainz could not be reached (ENOTFOUND)');
  });

  it('stops when the call is aborted', async () => {
    const { fetch } = answering(json(fixture('release-group-b1392450')));
    const controller = new AbortController();
    controller.abort(new Error('stop'));
    const client = new MusicBrainzClient({ fetch, clock: fakeClock().clock });
    await expect(
      client.get('artist/x', {}, z.object({}), 60, { signal: controller.signal }),
    ).rejects.toThrow('stop');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads cover art, and caches a 404 as no images', async () => {
    const { fetch } = answering(json(fixture('cover-art-b1392450')), json({}, { status: 404 }));
    const { cache, entries } = memoryCache();
    const client = new MusicBrainzClient({ fetch, clock: fakeClock().clock, cache });
    const art = await client.coverArt(`release-group/${okComputer}`, 60);
    expect(art.images).toHaveLength(2);
    await expect(client.coverArt('release-group/none', 60)).resolves.toEqual({ images: [] });
    await client.coverArt('release-group/none', 60);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(entries.get('caa:release-group/none')).toEqual({ images: [] });
  });
});
