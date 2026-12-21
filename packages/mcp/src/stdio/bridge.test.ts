import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { Client as ApiClient } from '@arrhub/contracts/client';
import { Client } from '@modelcontextprotocol/client';
import type { ElicitResult } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { confirm } from '../registry/confirm.js';
import { defineTool, jsonReply } from '../registry/tool.js';
import { createMcpHttpHandler, mcpProtocolVersion } from '../server/server.js';
import { readOptions } from './options.js';

// The port range kept for this work's servers.
const port = 4331;
const token = 'arrhub_mcp_test-token';
const root = join(import.meta.dirname, '../../../..');
const cli = join(import.meta.dirname, 'cli.ts');

const changes: string[] = [];
const tools = [
  defineTool({
    name: 'echo',
    description: 'Says it back.',
    input: z.object({ text: z.string() }),
    sources: ['user'],
    run: ({ text }) => jsonReply({ text }),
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

let server: Server;
const seenTokens: (string | undefined)[] = [];

beforeAll(async () => {
  const handler = createMcpHttpHandler({ tools, api: {} as ApiClient, version: '2.0.0' });
  server = createServer((request, response) => {
    seenTokens.push(request.headers.authorization);
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();
      return;
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') headers.set(name, value);
    }
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const web = new Request(`http://127.0.0.1:${String(port)}${request.url ?? '/'}`, {
      method: request.method ?? 'GET',
      headers,
      ...(hasBody && { body: Readable.toWeb(request) as ReadableStream, duplex: 'half' }),
    });
    void handler.fetch(web).then(async (answer) => {
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      if (answer.body) for await (const chunk of answer.body) response.write(chunk);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return async () => {
    await handler.close();
  };
});

afterAll(
  () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => {
        resolve();
      });
    }),
);

const startBridgeProcess = async (mode: 'modern' | 'legacy', answer?: () => ElicitResult) => {
  const client = new Client(
    { name: 'test', version: '1.0.0' },
    {
      ...(mode === 'modern' && { versionNegotiation: { mode: { pin: mcpProtocolVersion } } }),
      ...(answer && { capabilities: { elicitation: { form: {} } } }),
      logger: {},
    },
  );
  if (answer) client.setRequestHandler('elicitation/create', () => Promise.resolve(answer()));
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', '--conditions=@arrhub/source', cli],
      env: {
        ...(process.env as Record<string, string>),
        // Not /mcp: something on some Windows machines rewrites loopback answers for that path.
        ARRHUB_MCP_URL: `http://127.0.0.1:${String(port)}/endpoint`,
        ARRHUB_MCP_TOKEN: token,
      },
      cwd: root,
      stderr: 'pipe',
    }),
  );
  return client;
};

// Each test starts a Node process, which is slow on a busy machine.
describe.each(['modern', 'legacy'] as const)(
  'arrhub-mcp, to a %s stdio client',
  { timeout: 30_000 },
  (mode) => {
    it('forwards tool calls to the HTTP endpoint with the token', async () => {
      const client = await startBridgeProcess(mode);
      try {
        expect(client.getProtocolEra()).toBe(mode);
        expect(client.getServerVersion()).toMatchObject({ name: 'arrhub', version: '2.0.0' });
        const { tools: listed } = await client.listTools();
        expect(listed.map(({ name }) => name)).toEqual(['echo', 'add_note']);
        const result = await client.callTool({ name: 'echo', arguments: { text: 'hi' } });
        expect(result.structuredContent).toEqual({ text: 'hi' });
        expect(seenTokens.every((sent) => sent === `Bearer ${token}`)).toBe(true);
      } finally {
        await client.close();
      }
    });

    it('passes a confirmation to the user and back', async () => {
      changes.length = 0;
      let asked = 0;
      const client = await startBridgeProcess(mode, () => {
        asked += 1;
        return { action: 'accept', content: { confirm: true } };
      });
      try {
        const result = await client.callTool({ name: 'add_note', arguments: { text: 'milk' } });
        expect(result.structuredContent).toEqual({ added: 'milk' });
        expect(asked).toBe(1);
        expect(changes).toEqual(['milk']);
      } finally {
        await client.close();
      }
    });
  },
);

describe('readOptions', () => {
  it('takes the arguments over the environment', () => {
    const env = { ARRHUB_MCP_URL: 'http://a:1/mcp', ARRHUB_MCP_TOKEN: 'env' };
    expect(readOptions(['--url', 'http://b:2/mcp', '--token', 'arg'], env)).toEqual({
      url: 'http://b:2/mcp',
      token: 'arg',
    });
    expect(readOptions([], env)).toEqual({ url: 'http://a:1/mcp', token: 'env' });
  });

  it('uses this computer when no address is given', () => {
    expect(readOptions([], { ARRHUB_MCP_TOKEN: 't' })).toEqual({
      url: 'http://127.0.0.1:4848/mcp',
      token: 't',
    });
  });

  it('refuses a missing token, a bad address and an unknown option', () => {
    expect(readOptions([], {})).toHaveProperty('error', expect.stringMatching(/token/) as string);
    expect(readOptions(['--url', 'ftp://x'], { ARRHUB_MCP_TOKEN: 't' })).toHaveProperty(
      'error',
      expect.stringMatching(/http/) as string,
    );
    expect(readOptions(['--nope'], {})).toHaveProperty('error');
    expect(readOptions(['--help'], {})).toEqual({ error: '' });
  });
});
