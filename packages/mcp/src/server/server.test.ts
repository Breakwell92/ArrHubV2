import type { Client as ApiClient } from '@arrhub/contracts/client';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { ElicitResult } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { confirm } from '../registry/confirm.js';
import { loadTools } from '../registry/load.js';
import { defineTool, jsonReply } from '../registry/tool.js';
import type { Tool } from '../registry/tool.js';
import { createMcpHttpHandler, mcpProtocolVersion } from './server.js';

const status = {
  version: '2.0.0',
  startedAt: '2026-12-21T10:00:00.000Z',
  ai: { inUse: 'local' },
  disks: [],
  tools: { ffmpeg: { ok: true }, ffprobe: { ok: true } },
};
const api = { system: { status: vi.fn(() => Promise.resolve(status)) } } as unknown as ApiClient;

const changes: string[] = [];
const addNote = defineTool({
  name: 'add_note',
  description: 'Adds a note, after the user confirms.',
  input: z.object({ text: z.string() }),
  sources: ['user'],
  run: ({ text }, { mcp }) => {
    const confirmed = confirm(mcp, `Add the note "${text}"?`);
    if (confirmed !== true) return confirmed;
    changes.push(text);
    return jsonReply({ added: text });
  },
});
const leaky = defineTool({
  name: 'leaky',
  description: 'Answers with an overview by mistake.',
  sources: ['arrhub'],
  run: () => jsonReply({ title: 'Dune', overview: 'A story' }),
});
const broken = defineTool({
  name: 'broken',
  description: 'Fails.',
  sources: ['arrhub'],
  run: () => {
    throw new Error('the disk is full');
  },
});

type Mode = 'modern' | 'legacy';

const connect = async (
  tools: readonly Tool[],
  mode: Mode,
  answer?: (message: string) => ElicitResult,
) => {
  const errors: string[] = [];
  const handler = createMcpHttpHandler({
    tools,
    api,
    version: '2.0.0',
    onError: (error, tool) => errors.push(`${tool ?? ''}: ${error.message}`),
  });
  const client = new Client(
    { name: 'test', version: '1.0.0' },
    {
      ...(mode === 'modern' && { versionNegotiation: { mode: { pin: mcpProtocolVersion } } }),
      ...(answer && { capabilities: { elicitation: { form: {} } } }),
      logger: {},
    },
  );
  if (answer) {
    client.setRequestHandler('elicitation/create', (request) =>
      Promise.resolve(answer(request.params.message)),
    );
  }
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://arrhub.test/mcp'), {
      fetch: (input, init) => handler.fetch(new Request(input, init)),
    }),
  );
  return { client, errors, close: () => Promise.all([client.close(), handler.close()]) };
};

const text = (result: Awaited<ReturnType<Client['callTool']>>) =>
  result.content.map((item) => (item.type === 'text' ? item.text : '')).join('');

let close: (() => Promise<unknown>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
  changes.length = 0;
});

describe.each<Mode>(['modern', 'legacy'])('the MCP host, to a %s client', (mode) => {
  // Loading the folder imports each tool, which is slow on a busy machine.
  it('lists and runs the tools in the tools folder', { timeout: 20_000 }, async () => {
    const tools = await loadTools();
    const session = await connect(tools, mode);
    close = session.close;
    expect(session.client.getProtocolEra()).toBe(mode);
    const { tools: listed } = await session.client.listTools();
    expect(listed.map(({ name }) => name)).toContain('get_status');
    const result = await session.client.callTool({ name: 'get_status', arguments: {} });
    expect(result.structuredContent).toEqual({
      version: '2.0.0',
      startedAt: status.startedAt,
      ai: 'local',
    });
  });

  it('holds back an answer with TMDB data, and says why in the log', async () => {
    const session = await connect([leaky], mode);
    close = session.close;
    const result = await session.client.callTool({ name: 'leaky', arguments: {} });
    expect(result.isError).toBe(true);
    expect(text(result)).not.toMatch(/story|Dune/);
    expect(session.errors).toEqual([
      'leaky: The answer had TMDB data at content.0.text.overview, so it was not sent',
    ]);
  });

  it('turns a failing tool into an error the model can read', async () => {
    const session = await connect([broken], mode);
    close = session.close;
    const result = await session.client.callTool({ name: 'broken', arguments: {} });
    expect(result).toMatchObject({ isError: true });
    expect(text(result)).toBe('broken failed: the disk is full');
  });
});

describe('confirmation over HTTP', () => {
  it('asks the user to confirm before a change, and goes ahead on yes', async () => {
    const asked: string[] = [];
    const session = await connect([addNote], 'modern', (message) => {
      asked.push(message);
      return { action: 'accept', content: { confirm: true } };
    });
    close = session.close;
    const result = await session.client.callTool({
      name: 'add_note',
      arguments: { text: 'buy milk' },
    });
    expect(asked).toEqual(['Add the note "buy milk"?']);
    expect(result.structuredContent).toEqual({ added: 'buy milk' });
    expect(changes).toEqual(['buy milk']);
  });

  it.each<ElicitResult>([
    { action: 'decline' },
    { action: 'cancel' },
    { action: 'accept', content: { confirm: false } },
  ])('changes nothing when the answer is %j', async (answer) => {
    const session = await connect([addNote], 'modern', () => answer);
    close = session.close;
    const result = await session.client.callTool({ name: 'add_note', arguments: { text: 'x' } });
    expect(text(result)).toMatch(/did not confirm/);
    expect(changes).toEqual([]);
  });

  it('changes nothing for a client that cannot ask the user', async () => {
    const session = await connect([addNote], 'modern');
    close = session.close;
    await expect(
      session.client.callTool({ name: 'add_note', arguments: { text: 'x' } }),
    ).rejects.toThrow(/elicitation/);
    expect(changes).toEqual([]);
  });

  it('changes nothing for a 2025 client, which stateless HTTP cannot ask', async () => {
    const asked: string[] = [];
    const session = await connect([addNote], 'legacy', (message) => {
      asked.push(message);
      return { action: 'accept', content: { confirm: true } };
    });
    close = session.close;
    const result = await session.client.callTool({ name: 'add_note', arguments: { text: 'x' } });
    expect(result.isError).toBe(true);
    expect(asked).toEqual([]);
    expect(changes).toEqual([]);
  });
});

describe('the MCP host over HTTP', () => {
  it('keeps nothing between requests: no session id, and GET is refused', async () => {
    const handler = createMcpHttpHandler({ tools: [], api, version: '2.0.0' });
    close = () => handler.close();
    const response = await handler.fetch(
      new Request('http://arrhub.test/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            capabilities: {},
            clientInfo: { name: 'curl', version: '1' },
          },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('mcp-session-id')).toBeNull();
    const get = await handler.fetch(new Request('http://arrhub.test/mcp'));
    expect(get.status).toBe(405);
  });
});
