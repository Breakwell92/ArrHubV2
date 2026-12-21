import { confirm, defineTool, jsonReply, mcpProtocolVersion } from '@arrhub/mcp';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Config } from '../../config/config.js';
import { adminToken, asAdmin, createTestApp } from '../../testing/app.js';
import { createMcpFeature, mcpPath } from './index.js';

const changes: string[] = [];
const tools = [
  // Calls the REST API in process, as every tool does.
  defineTool({
    name: 'mcp_settings',
    description: 'The MCP settings.',
    sources: ['arrhub'],
    run: async (_input, { api }) => jsonReply(await api.ai.getMcp()),
  }),
  defineTool({
    name: 'add_note',
    description: 'Adds a note, after the user confirms.',
    input: z.object({ text: z.string() }),
    sources: ['user'],
    run: ({ text }, { mcp }) => {
      const confirmed = confirm(mcp, `Add "${text}"?`);
      if (confirmed !== true) return confirmed;
      changes.push(text);
      return jsonReply({ added: text });
    },
  }),
];

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  changes.length = 0;
});

const start = async (config: Partial<Config> = {}) => {
  const server = await createTestApp({
    config,
    features: { mcp: createMcpFeature({ tools, version: '2.0.0' }) },
  });
  cleanups.push(() => server.app.close());
  const rotate = async () => {
    const response = await server.app.inject({
      method: 'POST',
      url: '/api/ai/mcp/token',
      headers: asAdmin,
    });
    expect(response.statusCode).toBe(201);
    return z.object({ token: z.string() }).parse(response.json()).token;
  };
  const settings = async (body?: object) => {
    const response = await server.app.inject({
      method: body ? 'PATCH' : 'GET',
      url: '/api/ai/mcp',
      headers: asAdmin,
      ...(body && { payload: body }),
    });
    expect(response.statusCode).toBe(200);
    return response.json<unknown>();
  };
  /** An MCP initialize, as a 2025 client sends it first. */
  const post = (headers: Record<string, string> = {}, remoteAddress = '127.0.0.1') =>
    server.app.inject({
      method: 'POST',
      url: mcpPath,
      remoteAddress,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...headers,
      },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'test', version: '1' },
        },
      },
    });
  return { ...server, rotate, settings, post };
};

describe('the MCP settings', () => {
  it('start with no token, limited to the home network', async () => {
    const { settings } = await start();
    expect(await settings()).toEqual({ hasToken: false, homeNetworkOnly: true, dailyGrabCap: 10 });
  });

  it('make a token, show it once and keep only its hash', async () => {
    const { settings, rotate, database } = await start();
    const token = await rotate();
    expect(token).toMatch(/^arrhub_mcp_/);
    expect(await settings()).toEqual({ hasToken: true, homeNetworkOnly: true, dailyGrabCap: 10 });
    const stored = JSON.stringify(database.settings.get('mcp', z.unknown()));
    expect(stored).not.toContain(token);
    expect(stored).toMatch(/"tokenHash":"[0-9a-f]{64}"/);
  });

  it('open MCP beyond the home network and close it again', async () => {
    const { settings } = await start();
    expect(await settings({ homeNetworkOnly: false })).toEqual({
      hasToken: false,
      homeNetworkOnly: false,
      dailyGrabCap: 10,
    });
    expect(await settings({})).toMatchObject({ homeNetworkOnly: false });
    expect(await settings({ homeNetworkOnly: true })).toMatchObject({ homeNetworkOnly: true });
  });

  it('change the daily grab cap without touching the rest', async () => {
    const { settings, rotate } = await start();
    await rotate();
    expect(await settings({ dailyGrabCap: 3 })).toEqual({
      hasToken: true,
      homeNetworkOnly: true,
      dailyGrabCap: 3,
    });
    expect(await settings({ homeNetworkOnly: false })).toMatchObject({ dailyGrabCap: 3 });
    expect(await settings({ dailyGrabCap: 0 })).toMatchObject({ hasToken: true, dailyGrabCap: 0 });
  });

  it('need a device token', async () => {
    const { app } = await start();
    expect((await app.inject({ url: '/api/ai/mcp' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/ai/mcp/token' })).statusCode).toBe(401);
  });
});

describe('the MCP endpoint', () => {
  it('is off until a token is made', async () => {
    const { post } = await start();
    const response = await post({ authorization: `Bearer ${adminToken}` });
    expect(response.statusCode).toBe(401);
    expect(response.json<{ title: string }>().title).toMatch(/token is made/);
  });

  it('takes only its own token, not a device or admin token, nor an old one', async () => {
    const { post, rotate, pairDevice } = await start();
    const old = await rotate();
    const token = await rotate();
    expect((await post({ authorization: `Bearer ${token}` })).statusCode).toBe(200);
    for (const other of [old, adminToken, pairDevice().token, `${token}x`]) {
      const response = await post({ authorization: `Bearer ${other}` });
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
    }
    expect((await post()).statusCode).toBe(401);
  });

  it('answers only the home network unless the settings say otherwise', async () => {
    const { post, rotate, settings } = await start();
    const authorization = `Bearer ${await rotate()}`;
    expect((await post({ authorization }, '192.168.1.40')).statusCode).toBe(200);
    expect((await post({ authorization }, '100.88.1.2')).statusCode).toBe(200);
    const outside = await post({ authorization }, '203.0.113.9');
    expect(outside.statusCode).toBe(403);
    // A proxy on this computer passes on where the request came from.
    expect((await post({ authorization, 'x-forwarded-for': '203.0.113.9' })).statusCode).toBe(403);
    expect((await post({ authorization, 'tailscale-funnel-request': '?1' })).statusCode).toBe(403);
    await settings({ homeNetworkOnly: false });
    expect((await post({ authorization }, '203.0.113.9')).statusCode).toBe(200);
    // The token is still needed.
    expect((await post({}, '203.0.113.9')).statusCode).toBe(401);
  });

  it('uses the home networks in the configuration', async () => {
    const { post, rotate } = await start({ mcpHomeNetworks: ['192.168.50.0/24'] });
    const authorization = `Bearer ${await rotate()}`;
    expect((await post({ authorization }, '192.168.50.3')).statusCode).toBe(200);
    expect((await post({ authorization }, '127.0.0.1')).statusCode).toBe(403);
  });

  it('refuses a web page from another site', async () => {
    const { post, rotate } = await start();
    const authorization = `Bearer ${await rotate()}`;
    expect((await post({ authorization, origin: 'http://evil.example' })).statusCode).toBe(403);
    expect((await post({ authorization, origin: 'http://localhost:80' })).statusCode).toBe(200);
  });
});

describe('an MCP client over HTTP', () => {
  const connect = async (mode: 'modern' | 'legacy') => {
    const server = await start();
    const token = await server.rotate();
    // Through Fastify, without a socket: something on some Windows machines rewrites loopback
    // answers for paths ending in /mcp, which has nothing to do with ArrHub.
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
        ...(mode === 'modern' && { versionNegotiation: { mode: { pin: mcpProtocolVersion } } }),
        capabilities: { elicitation: { form: {} } },
        logger: {},
      },
    );
    client.setRequestHandler('elicitation/create', () =>
      Promise.resolve({ action: 'accept', content: { confirm: true } }),
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://localhost${mcpPath}`), {
        authProvider: { token: () => Promise.resolve(token) },
        fetch,
      }),
    );
    cleanups.push(() => client.close());
    return client;
  };

  it.each(['modern', 'legacy'] as const)(
    'runs tools over the REST API, as a %s client',
    async (mode) => {
      const client = await connect(mode);
      expect(client.getProtocolEra()).toBe(mode);
      expect(client.getServerVersion()).toMatchObject({ name: 'arrhub', version: '2.0.0' });
      const { tools: listed } = await client.listTools();
      expect(listed.map(({ name }) => name)).toEqual(['mcp_settings', 'add_note']);
      const result = await client.callTool({ name: 'mcp_settings', arguments: {} });
      expect(result.structuredContent).toEqual({
        hasToken: true,
        homeNetworkOnly: true,
        dailyGrabCap: 10,
      });
    },
  );

  it('asks the user to confirm a change', async () => {
    const client = await connect('modern');
    const result = await client.callTool({ name: 'add_note', arguments: { text: 'milk' } });
    expect(result.structuredContent).toEqual({ added: 'milk' });
    expect(changes).toEqual(['milk']);
  });
});
