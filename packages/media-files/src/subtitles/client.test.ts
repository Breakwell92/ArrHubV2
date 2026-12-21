import { afterEach, describe, expect, it } from 'vitest';
import { OpenSubtitlesClient, OpenSubtitlesError, imdbNumber, searchParameters } from './client.js';
import {
  defaultAnswer,
  loginAnswer,
  quotaAnswer,
  searchPage,
  searchResult,
  sendJson,
  startFakeOpenSubtitles,
  subtitleText,
} from './fake-opensubtitles.js';
import type { OpenSubtitlesOptions } from './client.js';
import type { Answer, FakeOpenSubtitles } from './fake-opensubtitles.js';

let fake: FakeOpenSubtitles | undefined;
afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

const start = async (answer?: Answer) => {
  fake = await startFakeOpenSubtitles(answer);
  return fake;
};

const sleeps: number[] = [];
const clientFor = (server: FakeOpenSubtitles, options: Partial<OpenSubtitlesOptions> = {}) => {
  sleeps.length = 0;
  return new OpenSubtitlesClient({
    apiKey: 'test-api-key',
    username: 'dan',
    password: 'secret-password',
    apiUrl: server.apiUrl,
    userAgent: 'ArrHub v0.0.0',
    // Waits are counted, not slept, except where a test wants the real gap.
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    ...options,
  });
};

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof OpenSubtitlesError ? error : undefined),
  );

describe('searchParameters', () => {
  it('sorts the parameters and writes them in lower case, as their API asks', () => {
    expect(
      searchParameters({
        query: 'The Movie',
        year: 2020,
        type: 'movie',
        movieHash: 'ABCDEF0123456789',
      }),
    ).toBe('languages=en&moviehash=abcdef0123456789&query=the+movie&type=movie&year=2020');
    expect(
      searchParameters({
        parentImdbId: 'tt0098904',
        seasonNumber: 1,
        episodeNumber: 2,
        type: 'episode',
      }),
    ).toBe('episode_number=2&languages=en&parent_imdb_id=98904&season_number=1&type=episode');
  });

  it('writes IMDb ids as the number alone', () => {
    expect(imdbNumber('tt0133093')).toBe('133093');
    expect(imdbNumber('133093')).toBe('133093');
    expect(imdbNumber('nm123x')).toBeUndefined();
  });
});

describe('OpenSubtitlesClient', () => {
  it('searches with the key and an app name', async () => {
    const server = await start();
    const results = await clientFor(server).search({ movieHash: '0123456789abcdef' });
    expect(results.map(({ id }) => id)).toEqual(['1']);
    const [request] = server.requests;
    expect(request?.url).toBe('/api/v1/subtitles?languages=en&moviehash=0123456789abcdef');
    expect(request?.headers['api-key']).toBe('test-api-key');
    expect(request?.headers['user-agent']).toBe('ArrHub v0.0.0');
  });

  it('signs in once, then downloads the file, without sending the key to the file link', async () => {
    const server = await start();
    const client = clientFor(server);
    const first = await client.download(10);
    await client.download(20);
    expect(new TextDecoder().decode(first.content)).toBe(subtitleText);
    expect(first.remaining).toBe(17);
    expect(
      server.requests.map(({ method, url }) => `${method} ${url.split('/subfile')[0] ?? ''}`),
    ).toEqual([
      'POST /api/v1/login',
      'POST /api/v1/download',
      'GET /download/10',
      'POST /api/v1/download',
      'GET /download/20',
    ]);
    const [login, download, file] = server.requests;
    expect(JSON.parse(login?.body ?? '')).toEqual({ username: 'dan', password: 'secret-password' });
    expect(download?.headers.authorization).toBe(`Bearer ${loginAnswer.token}`);
    expect(JSON.parse(download?.body ?? '')).toEqual({ file_id: 10 });
    expect(file?.headers['api-key']).toBeUndefined();
  });

  it('signs in again when the token is refused', async () => {
    let refused = false;
    const server = await start((request, response, origin) => {
      if (request.url === '/api/v1/download' && !refused) {
        refused = true;
        sendJson(response, { message: 'invalid token' }, 401);
        return;
      }
      defaultAnswer(request, response, origin);
    });
    await clientFor(server).download(10);
    expect(server.requests.filter(({ url }) => url === '/api/v1/login')).toHaveLength(2);
  });

  it('needs a username and password to download', async () => {
    const server = await start();
    const client = new OpenSubtitlesClient({
      apiKey: 'test-api-key',
      apiUrl: server.apiUrl,
      userAgent: 'ArrHub v0.0.0',
    });
    expect(client.canDownload).toBe(false);
    expect((await failure(client.download(10)))?.problem).toBe('unauthorized');
    expect(server.requests).toEqual([]);
  });

  it('waits as long as a 429 asks, then tries again', async () => {
    let limited = 2;
    const server = await start((request, response, origin) => {
      if (limited > 0) {
        limited -= 1;
        sendJson(response, { message: 'Throttle limit reached' }, 429, { 'retry-after': '2' });
        return;
      }
      defaultAnswer(request, response, origin);
    });
    const results = await clientFor(server).search({ query: 'movie' });
    expect(results).toHaveLength(1);
    expect(server.requests).toHaveLength(3);
    expect(sleeps.filter((ms) => ms === 2000)).toHaveLength(2);
  });

  it('gives up after its retries', async () => {
    const server = await start((_, response) => {
      sendJson(response, { message: 'Throttle limit reached' }, 429);
    });
    const error = await failure(clientFor(server, { maxRetries: 2 }).search({ query: 'movie' }));
    expect(error?.problem).toBe('rate_limited');
    expect(server.requests).toHaveLength(3);
  });

  it('tries a server error again, waiting longer each time', async () => {
    const server = await start((_, response) => {
      sendJson(response, { message: 'Bad gateway' }, 502);
    });
    const error = await failure(clientFor(server).search({ query: 'movie' }));
    expect(error?.problem).toBe('unavailable');
    expect(server.requests).toHaveLength(4);
    expect(sleeps.filter((ms) => ms >= 1000)).toEqual([1000, 2000, 4000]);
  });

  it('keeps 250 ms between requests', async () => {
    const server = await start();
    // The real wait, so the gaps can be measured.
    const client = clientFor(server, {
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    });
    await Promise.all([
      client.search({ query: 'a' }),
      client.search({ query: 'b' }),
      client.search({ query: 'c' }),
    ]);
    const times = server.requests.map(({ at }) => at);
    expect(times).toHaveLength(3);
    for (let index = 1; index < times.length; index += 1) {
      // A little slack for the timer's rounding.
      expect((times[index] ?? 0) - (times[index - 1] ?? 0)).toBeGreaterThanOrEqual(240);
    }
  });

  it('says when the downloads for the day are used up, and when they come back', async () => {
    const server = await start((request, response, origin) => {
      if (request.url === '/api/v1/download') {
        sendJson(response, quotaAnswer, 406);
        return;
      }
      defaultAnswer(request, response, origin);
    });
    const error = await failure(clientFor(server).download(10));
    expect(error?.problem).toBe('quota');
    expect(error?.retryAt?.toISOString()).toBe('2026-12-22T05:00:00.000Z');
  });

  it('refuses a refused key without retrying', async () => {
    const server = await start((_, response) => {
      sendJson(response, { message: 'You cannot consume this service' }, 403);
    });
    const error = await failure(clientFor(server).search({ query: 'movie' }));
    expect(error?.problem).toBe('unauthorized');
    expect(error?.message).not.toContain('test-api-key');
    expect(server.requests).toHaveLength(1);
  });

  it('refuses an answer of the wrong shape', async () => {
    const server = await start((_, response) => {
      sendJson(response, { data: [{ nope: true }] });
    });
    expect((await failure(clientFor(server).search({ query: 'movie' })))?.problem).toBe(
      'bad_response',
    );
  });

  it('says so when OpenSubtitles is unreachable', async () => {
    const server = await start();
    const { apiUrl } = server;
    await server.close();
    fake = undefined;
    const client = new OpenSubtitlesClient({
      apiKey: 'test-api-key',
      apiUrl,
      userAgent: 'ArrHub v0.0.0',
      sleep: () => Promise.resolve(),
    });
    expect((await failure(client.search({ query: 'movie' })))?.problem).toBe('unavailable');
  });

  it('parses results with the fields it reads', async () => {
    const server = await start((_, response) => {
      sendJson(response, searchPage([searchResult(5, { moviehash_match: true })]));
    });
    const [result] = await clientFor(server).search({ query: 'movie' });
    expect(result?.attributes).toMatchObject({
      language: 'en',
      moviehash_match: true,
      files: [{ file_id: 50 }],
    });
  });
});
