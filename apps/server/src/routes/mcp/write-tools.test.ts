// The MCP write tools end to end: an MCP client, the server's /mcp, the REST API in process, the
// grab route with its VPN check, and a fake qBittorrent and indexer. Nothing reaches the network.
import type { NetworkInterfaceInfo } from 'node:os';
import { IndexerIdSchema } from '@arrhub/contracts';
import type { IndexerResult, Search, Title } from '@arrhub/contracts';
import { FakeDownloadClient, FakeIndexerProvider } from '@arrhub/contracts/fakes';
import { judgeBinding } from '@arrhub/download-qbittorrent';
import type { LocalInterfaces, QbittorrentBinding } from '@arrhub/download-qbittorrent';
import { findTmdbData, mcpProtocolVersion } from '@arrhub/mcp';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { FeatureContext } from '../../app/feature.js';
import { asAdmin, createTestApp } from '../../testing/app.js';
import ai from '../ai/index.js';
import { createDownloadClientFeature } from '../download-client/index.js';
import { createGrabFeature } from '../grab/index.js';
import language from '../language/index.js';
import library from '../library/index.js';
import { createSearchFeature } from '../search/index.js';
import { createMcpFeature, mcpPath } from './index.js';

const indexerId = IndexerIdSchema.parse('00000000-0000-4000-8000-00000000000a');

const result = (releaseName: string, sizeGb: number): IndexerResult => ({
  releaseName,
  indexerId,
  downloadUrl: `magnet:?xt=urn:btih:${Buffer.from(releaseName).toString('hex').slice(0, 40)}`,
  sizeBytes: Math.round(sizeGb * 1024 ** 3),
  seeders: 40,
  categories: [2000],
  attributes: {},
});

const info = (address: string): NetworkInterfaceInfo => ({
  address,
  netmask: '255.255.255.0',
  family: 'IPv4',
  mac: '00:00:00:00:00:00',
  internal: false,
  cidr: `${address}/24`,
});

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const start = async () => {
  const qbittorrent = new FakeDownloadClient();
  const world: { binding: QbittorrentBinding; here: LocalInterfaces } = {
    binding: { interfaceId: 'wg0', address: '', up: [{ id: 'wg0', name: 'wg0' }] },
    here: { wg0: [info('10.2.0.2')] },
  };
  let context: FeatureContext | undefined;
  const server = await createTestApp({
    features: {
      ai,
      language,
      library,
      'download-client': createDownloadClientFeature(() => ({
        client: qbittorrent,
        vpn: {
          check: (required) => Promise.resolve(judgeBinding(required, world.binding, world.here)),
        },
      })),
      grab: createGrabFeature(),
      search: (feature) => {
        context = feature;
        return createSearchFeature()(feature);
      },
      // The real tools, from the MCP package's tools folder.
      mcp: createMcpFeature({ version: '2.0.0' }),
    },
  });
  cleanups.push(() => server.app.close());
  context?.registry.indexers.register(
    new FakeIndexerProvider({
      indexerId,
      capabilities: {
        categories: [{ id: 2000, name: 'Movies', mediaTypes: ['film'], platforms: [] }],
        filmIds: [],
        episodeIds: [],
      },
      results: [
        result('Heat.1995.1080p.BluRay.x264-GRP', 12),
        result('Heat.1995.1080p.WEB-DL.DDP5.1.H.264-GRP', 7),
      ],
    }),
  );

  const send = async (method: string, url: string, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: asAdmin,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      body: response.body === '' ? undefined : response.json<unknown>(),
    };
  };
  expect(
    (
      await send('PATCH', '/api/download-client', {
        baseUrl: 'http://127.0.0.1:8080',
        vpnInterface: 'wg0',
      })
    ).status,
  ).toBe(200);
  // No AI endpoint, so nothing is asked of a model; "always ask" makes every grab ask the person.
  server.database.ai.save({
    fallback: 'none',
    timeoutSeconds: 30,
    autoGrab: 'always_ask',
    autoPickClosest: true,
  });
  // A title of TMDB's, whose name must never reach the client.
  const film: Title = server.database.titles.create({
    mediaType: 'film',
    title: 'Heat',
    year: 1995,
    runtimeMinutes: 170,
    overview: 'A heist story',
    alternativeTitles: ['Heat Wave Alt'],
    externalIds: { tmdb: '949' },
    monitored: true,
    waitForMatch: false,
  });
  const token = z
    .object({ token: z.string() })
    .parse((await send('POST', '/api/ai/mcp/token')).body).token;

  const search = async (): Promise<Search> => {
    const started = (await send('POST', '/api/searches', { titleId: film.id })).body as Search;
    for (let tries = 0; tries < 200; tries += 1) {
      const body = (await send('GET', `/api/searches/${started.id}`)).body as Search;
      if (body.status === 'done') return body;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the search did not finish');
  };

  /** An MCP client through Fastify, without a socket: see index.test.ts for why. */
  const connect = async (asked: string[]) => {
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
      asked.push(request.params.message);
      return Promise.resolve({ action: 'accept', content: { confirm: true } });
    });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://localhost${mcpPath}`), {
        authProvider: { token: () => Promise.resolve(token) },
        fetch,
      }),
    );
    cleanups.push(() => client.close());
    return client;
  };

  const adds = () => qbittorrent.calls.filter(({ method }) => method === 'add');
  return { ...server, send, search, connect, adds, world, film };
};

const text = (result: Awaited<ReturnType<Client['callTool']>>) =>
  result.content.map((item) => (item.type === 'text' ? item.text : '')).join('');

describe('the MCP write tools through /mcp', () => {
  it(
    'grab after the person confirms, through the VPN check, up to the daily cap',
    { timeout: 30_000 },
    async () => {
      const { send, search, connect, adds, world, database, film } = await start();
      const found = await search();
      const [first, second] = found.entries.map(({ releaseId }) => releaseId);
      if (!first || !second) throw new Error('the search found too little');
      const asked: string[] = [];
      const client = await connect(asked);

      // The VPN is down: the grab route refuses, and the model reads why.
      world.binding = { ...world.binding, interfaceId: '' };
      const refused = await client.callTool({
        name: 'grab_release',
        arguments: { searchId: found.id, releaseId: first },
      });
      expect(refused.isError).toBe(true);
      expect(text(refused)).toMatch(/^Not grabbed: the VPN check failed/);
      expect(adds()).toHaveLength(0);

      world.binding = { ...world.binding, interfaceId: 'wg0' };
      await send('PATCH', '/api/ai/mcp', { dailyGrabCap: 1 });
      const grabbed = await client.callTool({
        name: 'grab_release',
        arguments: { searchId: found.id, releaseId: first },
      });
      expect(grabbed.structuredContent).toMatchObject({
        grabbed: true,
        titleId: film.id,
        releaseId: first,
        asked: true,
        grabsLeftToday: 0,
      });
      expect(adds()).toHaveLength(1);
      expect(database.grabs.list({ titleId: film.id })).toHaveLength(1);
      expect(asked[0]).toMatch(/^Grab this release\? Heat\.1995\.1080p\./);

      // The cap is reached: refused before asking.
      const capped = await client.callTool({
        name: 'grab_release',
        arguments: { searchId: found.id, releaseId: second },
      });
      expect(capped.isError).toBe(true);
      expect(text(capped)).toMatch(/daily cap of 1 MCP grabs is reached/);
      expect(adds()).toHaveLength(1);

      // Every answer and question: no TMDB data, no title fields, no torrent address.
      for (const reply of [refused, grabbed, capped, asked]) {
        expect(findTmdbData(reply)).toBeUndefined();
        const json = JSON.stringify(reply);
        for (const leak of ['A heist story', 'Heat Wave Alt', 'magnet:']) {
          expect(json).not.toContain(leak);
        }
        // The TMDB ID as a whole value, since a random ID can have the same digits in it.
        expect(json).not.toMatch(/(?<![\w.-])949(?![\w-])/);
      }
    },
  );
});
