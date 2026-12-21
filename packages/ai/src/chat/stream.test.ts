import { createServer } from 'node:http';
import type { IncomingHttpHeaders, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpAiClient } from '../client/client.js';
import type { AiEndpoint } from '../client/endpoint.js';
import { createThinkFilter } from './stream.js';
import type { ChatMessage, ChatRequest } from './types.js';

interface Seen {
  path: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}

/** What a fake server does with a request: stream these pieces, or answer a status. */
interface Script {
  status?: number;
  json?: unknown;
  /** Raw text written in turn, with a pause between. */
  pieces?: string[];
  /** Leaves the connection open after the pieces, as a stuck server would. */
  hang?: boolean;
  /** Breaks the connection after the pieces. */
  breakOff?: boolean;
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A model server on loopback that answers each request with the next script. */
const fakeServer = async (scripts: ((seen: Seen) => Script)[]) => {
  const seen: Seen[] = [];
  const open = new Set<ServerResponse>();
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      const entry = {
        path: request.url ?? '',
        headers: request.headers,
        body: (raw ? JSON.parse(raw) : {}) as Record<string, unknown>,
      };
      seen.push(entry);
      const script = scripts[seen.length - 1]?.(entry) ?? { status: 500 };
      if (script.status !== undefined) {
        response.writeHead(script.status, { 'content-type': 'application/json' });
        response.end('{}');
        return;
      }
      if (script.json !== undefined) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(script.json));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      open.add(response);
      const write = async () => {
        for (const piece of script.pieces ?? []) {
          response.write(piece);
          await new Promise((resolve) => setTimeout(resolve, 2));
        }
        if (script.breakOff) response.destroy();
        else if (!script.hang) response.end();
      };
      void write();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(
    () =>
      new Promise((resolve) => {
        for (const response of open) response.destroy();
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, seen };
};

const sse = (data: unknown, event?: string) =>
  `${event ? `event: ${event}\n` : ''}data: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`;

const openAiChunk = (delta: Record<string, unknown>, finish: string | null = null) =>
  sse({
    id: 'c',
    object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: finish }],
  });

const anthropicEvent = (data: Record<string, unknown>) => sse(data, String(data.type));

const openAi = (url: string, apiKey?: string): AiEndpoint => ({
  protocol: 'openai',
  baseUrl: `${url}/v1`,
  model: 'local-model',
  apiKey,
});
const anthropic = (url: string): AiEndpoint => ({
  protocol: 'anthropic',
  baseUrl: url,
  model: 'claude-sonnet-5-5',
  apiKey: 'sk-ant-test-key-0000000000',
});

const tools = [
  {
    name: 'get_status',
    description: 'Server status.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const ask = (messages: ChatMessage[]): ChatRequest => ({ system: 'Be brief.', messages, tools });

describe('chat, OpenAI-compatible', () => {
  it('streams text, hides <think>, and sends the tools', async () => {
    const model = await fakeServer([
      () => ({
        pieces: [
          openAiChunk({ role: 'assistant', content: '<thi' }),
          openAiChunk({ content: 'nk>hmm</think>\n\nHel' }),
          openAiChunk({ content: 'lo!' }),
          openAiChunk({}, 'stop'),
          sse('[DONE]'),
        ],
      }),
    ]);
    const client = new HttpAiClient({
      local: openAi(model.url),
      fallback: 'none',
      timeoutSeconds: 5,
    });
    const pieces: string[] = [];
    const answer = await client.chat(ask([{ role: 'user', text: 'hi' }]), {
      onText: (text) => pieces.push(text),
    });
    expect(answer).toMatchObject({
      reachable: true,
      endpoint: 'local',
      turn: { text: 'Hello!', toolCalls: [], stop: 'end' },
    });
    expect(pieces.join('')).toBe('Hello!');
    expect(model.seen[0]?.path).toBe('/v1/chat/completions');
    expect(model.seen[0]?.body).toMatchObject({
      model: 'local-model',
      stream: true,
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'hi' },
      ],
      tools: [
        {
          type: 'function',
          function: { name: 'get_status', description: 'Server status.', parameters: {} },
        },
      ],
    });
  });

  it('puts a tool call together from its pieces, and sends results as tool messages', async () => {
    const model = await fakeServer([
      () => ({
        pieces: [
          openAiChunk({
            tool_calls: [
              {
                index: 0,
                id: 'call_1',
                type: 'function',
                function: { name: 'get_', arguments: '' },
              },
            ],
          }),
          openAiChunk({
            tool_calls: [{ index: 0, function: { name: 'status', arguments: '{"a"' } }],
          }),
          openAiChunk({ tool_calls: [{ index: 0, function: { arguments: ':1}' } }] }),
          openAiChunk({}, 'tool_calls'),
          sse('[DONE]'),
        ],
      }),
    ]);
    const client = new HttpAiClient({
      local: openAi(model.url),
      fallback: 'none',
      timeoutSeconds: 5,
    });
    const answer = await client.chat(
      ask([
        { role: 'user', text: 'status?' },
        {
          role: 'assistant',
          text: '',
          toolCalls: [{ id: 'call_0', name: 'get_status', input: {} }],
        },
        {
          role: 'tool',
          callId: 'call_0',
          name: 'get_status',
          content: '{"ok":true}',
          isError: false,
        },
      ]),
    );
    expect(answer).toMatchObject({
      reachable: true,
      turn: {
        stop: 'tool_calls',
        toolCalls: [{ id: 'call_1', name: 'get_status', input: { a: 1 } }],
      },
    });
    expect(model.seen[0]?.body.messages).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'status?' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_0', type: 'function', function: { name: 'get_status', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'call_0', content: '{"ok":true}' },
    ]);
  });

  it('reads an answer that came whole, though asked to stream', async () => {
    const model = await fakeServer([
      () => ({
        json: {
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'x y',
                    type: 'function',
                    function: { name: 'get_status', arguments: 'nope' },
                  },
                ],
              },
              finish_reason: 'tool_calls',
            },
          ],
        },
      }),
    ]);
    const client = new HttpAiClient({
      local: openAi(model.url),
      fallback: 'none',
      timeoutSeconds: 5,
    });
    const answer = await client.chat(ask([{ role: 'user', text: 'hi' }]));
    if (!answer.reachable) throw new Error(answer.reason);
    const [call] = answer.turn.toolCalls;
    // An id Anthropic wouldn't take is replaced, and arguments that aren't JSON are said to be.
    expect(call?.id).toMatch(/^call_[a-f0-9]{32}$/);
    expect(call).toMatchObject({
      name: 'get_status',
      input: {},
      invalidInput: expect.any(String) as string,
    });
  });

  it('scrubs keys, links and folders from what it sends', async () => {
    const model = await fakeServer([() => ({ pieces: [openAiChunk({ content: 'ok' }, 'stop')] })]);
    const key = 'sk-local-very-secret-key';
    const client = new HttpAiClient({
      local: openAi(model.url, key),
      fallback: 'none',
      timeoutSeconds: 5,
    });
    await client.chat(
      ask([
        { role: 'user', text: `my key is ${key}` },
        {
          role: 'assistant',
          text: '',
          toolCalls: [{ id: 'call_0', name: 'get_status', input: {} }],
        },
        {
          role: 'tool',
          callId: 'call_0',
          name: 'get_status',
          content: 'D:\\Media\\Films\\a.mkv https://tracker.example/announce?passkey=abc',
          isError: false,
        },
      ]),
    );
    const sent = JSON.stringify(model.seen[0]?.body);
    expect(sent).not.toContain(key);
    expect(sent).not.toContain('Media');
    expect(sent).not.toContain('passkey=abc');
    expect(sent).toContain('a.mkv');
  });
});

describe('chat, Anthropic', () => {
  it('streams text and a tool use, keeping its blocks to send back', async () => {
    const model = await fakeServer([
      () => ({
        pieces: [
          anthropicEvent({ type: 'message_start', message: { content: [] } }),
          anthropicEvent({
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'thinking', thinking: '', signature: '' },
          }),
          anthropicEvent({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'signature_delta', signature: 'sig' },
          }),
          anthropicEvent({ type: 'content_block_stop', index: 0 }),
          anthropicEvent({
            type: 'content_block_start',
            index: 1,
            content_block: { type: 'text', text: '' },
          }),
          anthropicEvent({ type: 'ping' }),
          anthropicEvent({
            type: 'content_block_delta',
            index: 1,
            delta: { type: 'text_delta', text: 'Checking' },
          }),
          anthropicEvent({ type: 'content_block_stop', index: 1 }),
          anthropicEvent({
            type: 'content_block_start',
            index: 2,
            content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_status', input: {} },
          }),
          anthropicEvent({
            type: 'content_block_delta',
            index: 2,
            delta: { type: 'input_json_delta', partial_json: '{"verbose":' },
          }),
          anthropicEvent({
            type: 'content_block_delta',
            index: 2,
            delta: { type: 'input_json_delta', partial_json: ' true}' },
          }),
          anthropicEvent({ type: 'content_block_stop', index: 2 }),
          anthropicEvent({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
          anthropicEvent({ type: 'message_stop' }),
        ],
      }),
    ]);
    const client = new HttpAiClient({
      fallback: 'frontier',
      frontier: anthropic(model.url),
      timeoutSeconds: 5,
    });
    const answer = await client.chat(ask([{ role: 'user', text: 'status?' }]));
    expect(answer).toMatchObject({
      reachable: true,
      endpoint: 'frontier',
      turn: {
        text: 'Checking',
        stop: 'tool_calls',
        toolCalls: [{ id: 'toolu_1', name: 'get_status', input: { verbose: true } }],
        anthropicContent: [
          { type: 'thinking', thinking: '', signature: 'sig' },
          { type: 'text', text: 'Checking' },
          { type: 'tool_use', id: 'toolu_1', name: 'get_status', input: { verbose: true } },
        ],
      },
    });
    expect(model.seen[0]?.path).toBe('/v1/messages');
    expect(model.seen[0]?.headers['anthropic-version']).toBeDefined();
    expect(model.seen[0]?.body).toMatchObject({
      model: 'claude-sonnet-5-5',
      system: 'Be brief.',
      stream: true,
      tools: [{ name: 'get_status', description: 'Server status.', input_schema: {} }],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'status?' }] }],
    });
  });

  it('sends results first in one user message, and its own blocks back unchanged', async () => {
    const model = await fakeServer([
      () => ({
        pieces: [
          anthropicEvent({
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: '' },
          }),
          anthropicEvent({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: 'Up.' },
          }),
          anthropicEvent({ type: 'content_block_stop', index: 0 }),
          anthropicEvent({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }),
        ],
      }),
    ]);
    const client = new HttpAiClient({
      fallback: 'frontier',
      frontier: anthropic(model.url),
      timeoutSeconds: 5,
    });
    const blocks = [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'tool_use', id: 'toolu_1', name: 'get_status', input: {} },
    ];
    const answer = await client.chat(
      ask([
        { role: 'user', text: 'status?' },
        {
          role: 'assistant',
          text: '',
          toolCalls: [{ id: 'toolu_1', name: 'get_status', input: {} }],
          anthropicContent: blocks,
        },
        { role: 'tool', callId: 'toolu_1', name: 'get_status', content: 'down', isError: true },
        { role: 'user', text: 'and now?' },
      ]),
    );
    expect(answer).toMatchObject({ reachable: true, turn: { text: 'Up.', stop: 'end' } });
    expect(model.seen[0]?.body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'status?' }] },
      { role: 'assistant', content: blocks },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'down', is_error: true },
          { type: 'text', text: 'and now?' },
        ],
      },
    ]);
  });

  it('sends an OpenAI model’s calls as tool use blocks', async () => {
    const model = await fakeServer([
      () => ({
        pieces: [anthropicEvent({ type: 'message_delta', delta: { stop_reason: 'end_turn' } })],
      }),
    ]);
    const client = new HttpAiClient({
      fallback: 'frontier',
      frontier: anthropic(model.url),
      timeoutSeconds: 5,
    });
    await client.chat(
      ask([
        { role: 'user', text: 'status?' },
        {
          role: 'assistant',
          text: 'Looking.',
          toolCalls: [{ id: 'call_1', name: 'get_status', input: {} }],
        },
        { role: 'tool', callId: 'call_1', name: 'get_status', content: '', isError: false },
      ]),
    );
    expect(model.seen[0]?.body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'status?' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Looking.' },
          { type: 'tool_use', id: 'call_1', name: 'get_status', input: {} },
        ],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '(no output)' }],
      },
    ]);
  });
});

describe('chat fallback', () => {
  it('has no AI without an endpoint', async () => {
    const client = new HttpAiClient({ fallback: 'none', timeoutSeconds: 5 });
    expect(await client.chat(ask([{ role: 'user', text: 'hi' }]))).toEqual({
      reachable: false,
      reason: 'No AI is set up',
      cutOff: false,
    });
  });

  it('asks the frontier model when the local one fails before answering', async () => {
    const local = await fakeServer([() => ({ status: 503 })]);
    const frontier = await fakeServer([
      () => ({
        pieces: [
          anthropicEvent({
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: '' },
          }),
          anthropicEvent({
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: 'Hi' },
          }),
          anthropicEvent({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }),
        ],
      }),
    ]);
    const client = new HttpAiClient({
      local: openAi(local.url),
      fallback: 'frontier',
      frontier: anthropic(frontier.url),
      timeoutSeconds: 5,
    });
    expect(await client.chat(ask([{ role: 'user', text: 'hi' }]))).toMatchObject({
      reachable: true,
      endpoint: 'frontier',
      turn: { text: 'Hi' },
    });
  });

  it('stops without a fallback once part of an answer was shown', async () => {
    const local = await fakeServer([
      () => ({ pieces: [openAiChunk({ content: 'Half an' })], breakOff: true }),
    ]);
    const frontier = await fakeServer([]);
    const client = new HttpAiClient({
      local: openAi(local.url),
      fallback: 'frontier',
      frontier: anthropic(frontier.url),
      timeoutSeconds: 5,
    });
    const answer = await client.chat(ask([{ role: 'user', text: 'hi' }]));
    expect(answer).toMatchObject({ reachable: false, cutOff: true });
    expect(frontier.seen).toHaveLength(0);
  });

  it('times out a stream that goes quiet', async () => {
    const local = await fakeServer([() => ({ pieces: [], hang: true })]);
    const client = new HttpAiClient({
      local: openAi(local.url),
      fallback: 'none',
      timeoutSeconds: 0.2,
    });
    expect(await client.chat(ask([{ role: 'user', text: 'hi' }]))).toEqual({
      reachable: false,
      reason: 'The local model: no answer within 0.2 s',
      cutOff: false,
    });
  });

  it('rejects when the caller aborts', async () => {
    const local = await fakeServer([() => ({ pieces: [], hang: true })]);
    const client = new HttpAiClient({
      local: openAi(local.url),
      fallback: 'none',
      timeoutSeconds: 5,
    });
    const stop = new AbortController();
    const asked = client.chat(ask([{ role: 'user', text: 'hi' }]), { signal: stop.signal });
    setTimeout(() => {
      stop.abort(new Error('left'));
    }, 50);
    await expect(asked).rejects.toThrow('left');
  });
});

describe('createThinkFilter', () => {
  it('hides think sections split anywhere', () => {
    const filter = createThinkFilter();
    const text = '<think>a</think>\n\nOne <think>b</think>two';
    let shown = '';
    for (const char of text) shown += filter.push(char);
    shown += filter.end();
    expect(shown).toBe('One two');
  });

  it('keeps a lone < that starts no tag', () => {
    const filter = createThinkFilter();
    expect(filter.push('a <') + filter.push('b') + filter.end()).toBe('a <b');
  });
});
