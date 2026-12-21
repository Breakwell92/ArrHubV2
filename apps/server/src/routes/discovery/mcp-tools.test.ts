// find_title, suggest_titles and add_title end to end: an MCP client, the server's /mcp, the REST
// API in process, and fake TMDB and AniList. Nothing reaches the network. Nothing TMDB said of a
// title may reach the client: not in an answer, and not in a request to confirm.
import type { MetadataTitle, TitleId } from '@arrhub/contracts';
import { FakeMetadataProvider } from '@arrhub/contracts/fakes';
import { mcpProtocolVersion } from '@arrhub/mcp';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { asAdmin, createTestApp } from '../../testing/app.js';
import ai from '../ai/index.js';
import language from '../language/index.js';
import library from '../library/index.js';
import { createMcpFeature, mcpPath } from '../mcp/index.js';
import quality from '../quality/index.js';
import settings from '../settings/index.js';
import { FakeAniList } from './fakes.js';
import discovery from './index.js';

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

// TMDB's films and series. Every name, year, overview, id and address here is TMDB's.
const tmdbTitles: MetadataTitle[] = [
  {
    mediaType: 'film',
    title: 'Quixotic Larceny',
    originalTitle: 'Larcin Quichottesque',
    year: 1987,
    overview: 'Four thieves rob a lighthouse',
    externalIds: { tmdb: '9876543', imdb: 'tt7654321' },
    alternativeTitles: ['Lighthouse Robbers'],
    posterUrl: 'https://image.tmdb.org/t/p/w500/quixotic.jpg',
  },
  {
    mediaType: 'film',
    title: 'Quixotic Larceny II',
    year: 1991,
    overview: 'They rob it again',
    externalIds: { tmdb: '9876544' },
    alternativeTitles: [],
  },
  {
    mediaType: 'series',
    title: 'Quixotic Larceny: Chronicles',
    year: 1993,
    overview: 'Every week, a heist',
    externalIds: { tmdb: '5550001', tvdb: '7770001' },
    alternativeTitles: [],
  },
];
const leaks = [
  'Quixotic',
  'Larcin',
  'Lighthouse',
  'thieves',
  'rob it',
  'a heist',
  'image.tmdb',
  'quixotic.jpg',
  'tt7654321',
];
// Numbers only count as a leak as a whole token, not inside a random handle or uuid.
const leakNumbers = ['9876543', '9876544', '5550001', '7770001', '1987', '1991', '1993'];

const expectNoTmdb = (seen: unknown) => {
  const text = typeof seen === 'string' ? seen : JSON.stringify(seen);
  for (const leak of leaks) expect(text).not.toContain(leak);
  for (const number of leakNumbers) {
    expect(text).not.toMatch(new RegExp(`(?<![\\w-])${number}(?![\\w-])`));
  }
};

const start = async () => {
  const tmdb = new FakeMetadataProvider({
    entries: tmdbTitles.map((title) => ({
      title,
      ...(title.mediaType === 'series' && {
        children: { kind: 'episodes' as const, seasons: [], episodes: [] },
      }),
    })),
  });
  const anime = (id: string, title: string, year: number, format: MetadataTitle['format']) => ({
    mediaType: 'anime' as const,
    title,
    year,
    format,
    externalIds: { anilist: id },
    alternativeTitles: [],
  });
  const anilist = new FakeAniList([
    { title: anime('47', 'Akira', 1988, 'movie'), genres: ['Action', 'Sci-Fi'] },
    { title: anime('43', 'Ghost in the Shell', 1995, 'movie'), genres: ['Sci-Fi'], likes: ['47'] },
    { title: anime('1', 'Cowboy Bebop', 1998, 'tv'), genres: ['Action'], likes: ['47'] },
  ]);
  const server = await createTestApp({
    features: {
      ai,
      language,
      library,
      quality,
      settings,
      discovery,
      'metadata-tmdb': ({ registry }) => {
        registry.metadata.register(tmdb);
      },
      'metadata-anilist': ({ registry }) => {
        registry.metadata.register(anilist);
      },
      // The real tools, from the MCP package's tools folder.
      mcp: createMcpFeature({ version: '2.0.0' }),
    },
  });
  cleanups.push(() => server.app.close());
  const send = async (method: 'GET' | 'POST', url: string) => {
    const response = await server.app.inject({ method, url, headers: asAdmin });
    return { status: response.statusCode, body: response.json<unknown>() };
  };
  const token = z
    .object({ token: z.string() })
    .parse((await send('POST', '/api/ai/mcp/token')).body).token;

  /** Everything the client was shown: answers and requests to confirm. */
  const seen: unknown[] = [];
  /** An MCP client through Fastify, without a socket, as in the MCP feature's own tests. */
  const connect = async () => {
    const fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const answer = await server.app.inject({
        method: request.method as 'GET' | 'POST' | 'DELETE',
        url: url.pathname + url.search,
        headers: Object.fromEntries(request.headers),
        ...(request.body && { payload: await request.text() }),
      });
      const headers = new Headers();
      for (const [name, value] of Object.entries(answer.headers)) {
        if (value !== undefined) headers.set(name, String(value));
      }
      const status = answer.statusCode;
      return new Response(status === 202 ? null : answer.rawPayload, { status, headers });
    };
    const client = new Client(
      { name: 'test', version: '1.0.0' },
      {
        versionNegotiation: { mode: { pin: mcpProtocolVersion } },
        capabilities: { elicitation: { form: {} } },
        logger: {},
      },
    );
    client.setRequestHandler('elicitation/create', (request) => {
      seen.push(request.params.message);
      return Promise.resolve({ action: 'accept', content: { confirm: true } });
    });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://localhost${mcpPath}`), {
        authProvider: { token: () => Promise.resolve(token) },
        fetch,
      }),
    );
    cleanups.push(() => client.close());
    const call = async (name: string, args: object) => {
      const result = await client.callTool({ name, arguments: args as Record<string, unknown> });
      seen.push(result);
      return result;
    };
    return { client, call };
  };
  return { ...server, send, connect, seen, tmdb, anilist };
};

describe('the MCP discovery tools through /mcp', () => {
  it(
    'find films by handle, add one by its handle, and never show the client TMDB data',
    { timeout: 30_000 },
    async () => {
      const { connect, seen, send, database, lines } = await start();
      const { client, call } = await connect();
      const tools = (await client.listTools()).tools.map(({ name }) => name);
      expect(tools).toEqual(expect.arrayContaining(['find_title', 'suggest_titles', 'add_title']));

      const found = await call('find_title', { query: 'quixotic larceny', year: 1987 });
      expect(found.isError).toBeFalsy();
      const answer = found.structuredContent as {
        anime: unknown[];
        candidates: { handle: string; type: string; state: string }[];
        notes: string[];
      };
      expect(answer.candidates.map(({ type, state }) => `${type} ${state}`)).toEqual([
        'film new',
        'film new',
        'series new',
      ]);
      const [first] = answer.candidates;
      if (!first) throw new Error('nothing found');

      // The person's screen can show the name; the model never calls this.
      const shown = await send('GET', `/api/discover/candidates/${first.handle}`);
      expect(shown.body).toMatchObject({ title: 'Quixotic Larceny', year: 1987 });

      const added = await call('add_title', {
        mediaType: 'film',
        candidate: first.handle,
        asked: 'the lighthouse one',
      });
      // The user's own words came back in the confirmation, so take them out before looking.
      const addedText = JSON.stringify(added).replaceAll('the lighthouse one', '');
      expect(added.isError).toBeFalsy();
      const titleId = (added.structuredContent as { titleId: TitleId }).titleId;
      expect(database.titles.get(titleId)?.externalIds).toEqual({
        tmdb: '9876543',
        imdb: 'tt7654321',
      });

      // Now it is in the library, a new search says so, by ArrHub id.
      const again = await call('find_title', { query: 'quixotic larceny', mediaType: ['film'] });
      expect(
        (again.structuredContent as { candidates: { state: string; titleId?: string }[] })
          .candidates[0],
      ).toMatchObject({ state: 'wanted', titleId });

      const confirmations = seen.filter((item) => typeof item === 'string');
      expect(confirmations).toEqual([
        expect.stringMatching(
          /^Add the film "the lighthouse one" \(the candidate cand_/,
        ) as unknown,
      ]);
      expectNoTmdb(addedText);
      expectNoTmdb(
        seen
          .filter((item) => item !== added)
          .map((item) =>
            typeof item === 'string' ? item.replaceAll('the lighthouse one', '') : item,
          ),
      );
      expect(lines.join('\n')).not.toMatch(/did not fit its output|had TMDB data/);
    },
  );

  it('find and suggest anime from AniList, and say films and series cannot be suggested', async () => {
    const { connect, seen, tmdb } = await start();
    const { call } = await connect();
    const found = await call('find_title', { query: 'Akira', mediaType: ['anime'] });
    expect(found.structuredContent).toEqual({
      anime: [
        {
          anilistId: '47',
          name: 'Akira',
          nameFrom: 'anilist',
          year: 1988,
          format: 'movie',
          state: 'new',
        },
      ],
      candidates: [],
      notes: [],
    });

    const suggested = await call('suggest_titles', {
      prompt: '90s anime films like Akira',
      like: 'Akira',
      formats: ['movie'],
      yearFrom: 1990,
      yearTo: 1999,
    });
    expect(suggested.structuredContent).toMatchObject({
      items: [{ anilistId: '43', name: 'Ghost in the Shell', genres: ['Sci-Fi'], state: 'new' }],
      like: { anilistId: '47', name: 'Akira' },
      note: expect.stringContaining('anime only') as unknown,
    });

    const films = await call('suggest_titles', { prompt: '90s heist films', mediaType: 'film' });
    expect(films.structuredContent).toMatchObject({
      items: [],
      note: expect.stringContaining('cannot suggest films or series') as unknown,
    });
    // Suggesting never touched TMDB.
    expect(tmdb.calls).toEqual([]);
    expectNoTmdb(seen);
  });
});
