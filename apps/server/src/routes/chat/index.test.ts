// The chat end to end: a fake model server on loopback in each API style, the real AI client
// with its fallback, the real MCP tools called in process, and the REST API behind them.
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ChatEvent } from '@arrhub/contracts';
import { ChatEventSchema } from '@arrhub/contracts';
import { confirm, defineTool, jsonReply, loadTools } from '@arrhub/mcp';
import type { Tool } from '@arrhub/mcp';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { asAdmin, createTestApp } from '../../testing/app.js';
import ai from '../ai/index.js';
import language from '../language/index.js';
import library from '../library/index.js';
import system from '../system/index.js';
import { createChatFeature } from './index.js';
import type { ChatFeatureOptions } from './index.js';

type Protocol = 'openai' | 'anthropic';

interface Call {
  id: string;
  name: string;
  input?: Record<string, unknown>;
}

/** What the fake model answers: text, tool calls, or both. */
interface Intent {
  text?: string;
  calls?: Call[];
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const sse = (data: unknown, event?: string) =>
  `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`;

/** An intent as a stream in the API style, text in two pieces. */
const render = (protocol: Protocol, { text = '', calls = [] }: Intent): string[] => {
  const halves = text === '' ? [] : [text.slice(0, 3), text.slice(3)];
  if (protocol === 'openai') {
    const chunk = (delta: object, finish: string | null = null) =>
      sse({ choices: [{ index: 0, delta, finish_reason: finish }] });
    return [
      ...halves.map((half) => chunk({ content: half })),
      ...calls.map((call, index) =>
        chunk({
          tool_calls: [
            {
              index,
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: JSON.stringify(call.input ?? {}) },
            },
          ],
        }),
      ),
      chunk({}, calls.length > 0 ? 'tool_calls' : 'stop'),
      'data: [DONE]\n\n',
    ];
  }
  const event = (data: Record<string, unknown>) => sse(data, String(data.type));
  const textBlocks =
    halves.length === 0
      ? []
      : [
          event({
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: '' },
          }),
          ...halves.map((half) =>
            event({
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: half },
            }),
          ),
          event({ type: 'content_block_stop', index: 0 }),
        ];
  return [
    event({ type: 'message_start', message: { content: [] } }),
    ...textBlocks,
    ...calls.flatMap((call, position) => {
      const index = position + 1;
      return [
        event({
          type: 'content_block_start',
          index,
          content_block: { type: 'tool_use', id: call.id, name: call.name, input: {} },
        }),
        event({
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input ?? {}) },
        }),
        event({ type: 'content_block_stop', index }),
      ];
    }),
    event({
      type: 'message_delta',
      delta: { stop_reason: calls.length > 0 ? 'tool_use' : 'end_turn' },
    }),
    event({ type: 'message_stop' }),
  ];
};

/** A model server on loopback. `answer` picks the reply from the request's body and its number. */
const fakeModel = async (
  protocol: Protocol,
  answer: (body: Record<string, unknown>, index: number) => Intent,
) => {
  const bodies: string[] = [];
  const open = new Set<ServerResponse>();
  const server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      // The status check (the get_status tool reads system status) lists the models.
      if (request.method === 'GET' && request.url?.endsWith('/models')) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ data: [{ id: 'local-model' }] }));
        return;
      }
      bodies.push(raw);
      const intent = answer(JSON.parse(raw) as Record<string, unknown>, bodies.length - 1);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      open.add(response);
      for (const piece of render(protocol, intent)) response.write(piece);
      response.end();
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
  const url = `http://127.0.0.1:${String(port)}`;
  return {
    bodies,
    settings:
      protocol === 'openai'
        ? { local: { protocol, baseUrl: `${url}/v1`, model: 'local-model' }, fallback: 'none' }
        : {
            fallback: 'frontier',
            frontier: {
              protocol,
              baseUrl: url,
              model: 'claude-sonnet-5-5',
              apiKey: 'sk-ant-test-0000000000000000',
            },
          },
  };
};

/** The last message of the conversation the model was sent, in either style. */
const lastSent = (body: Record<string, unknown>): string => {
  const messages = body.messages as unknown[];
  return JSON.stringify(messages.at(-1));
};

/** A write tool, through the same confirmation as the real ones. */
const createRenameTool = (changes: string[]): Tool =>
  defineTool({
    name: 'rename_thing',
    description: 'Renames the thing. Asks first.',
    input: z.object({ to: z.string() }),
    sources: ['user'],
    run: ({ to }, { mcp }) => {
      const confirmed = confirm(mcp, `Rename the thing to ${to}?`);
      if (confirmed !== true) return confirmed;
      changes.push(to);
      return jsonReply({ renamed: true });
    },
  });

/** A tool with a slip: its answer has a TMDB field, which the guard must hold back. */
const leakyTool = defineTool({
  name: 'leaky_tool',
  description: 'Answers with something it should not.',
  sources: ['arrhub'],
  run: () => jsonReply({ name: 'Zyxquorp Rising', overview: 'Zyxquorp Rising is a heist film' }),
});

/** A tool that declares its output and then answers with more than it, as a handle tool must not. */
const misfitTool = defineTool({
  name: 'misfit_tool',
  description: 'Answers outside its declared output.',
  sources: ['arrhub'],
  output: z.strictObject({ candidates: z.array(z.strictObject({ handle: z.string() })) }),
  run: () => jsonReply({ candidates: [{ handle: 'cand_1', label: 'Zyxquorp Rising' }] }),
});

const start = async (options: ChatFeatureOptions & { changes?: string[] } = {}) => {
  const changes = options.changes ?? [];
  const tools = [...(await loadTools()), createRenameTool(changes), leakyTool, misfitTool];
  const server = await createTestApp({
    features: { ai, language, library, system, chat: createChatFeature({ tools, ...options }) },
  });
  cleanups.push(() => {
    // A connection whose client left can linger in fetch's pool for seconds.
    server.app.server.closeAllConnections();
    return server.app.close();
  });
  const base = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const phone = server.pairDevice();
  const tablet = server.pairDevice();

  const setModel = async (settings: object) => {
    const response = await server.app.inject({
      method: 'PATCH',
      url: '/api/ai/settings',
      headers: asAdmin,
      payload: settings,
    });
    expect(response.statusCode).toBe(200);
  };

  const call = async (method: string, url: string, headers: object, payload?: object) => {
    const response = await server.app.inject({
      method: method as 'GET',
      url,
      headers: headers as Record<string, string>,
      ...(payload && { payload }),
    });
    return {
      status: response.statusCode,
      body: response.body ? response.json<unknown>() : undefined,
    };
  };

  /** Sends a message and reads the stream to its end. `onEvent` can answer as events come. */
  const chat = async (
    message: string,
    {
      conversationId,
      device = phone,
      onEvent,
    }: {
      conversationId?: string;
      device?: typeof phone;
      onEvent?: (event: ChatEvent, conversationId: string) => void | Promise<void>;
    } = {},
  ) => {
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { ...device.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ message, ...(conversationId && { conversationId }) }),
    });
    if (!response.ok || !response.body) return { status: response.status, events: [], id: '' };
    const events: ChatEvent[] = [];
    let id = '';
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk as Uint8Array, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        if (part.startsWith(':')) continue;
        const event = ChatEventSchema.parse(JSON.parse(part.replace(/^data: /, '')));
        if (event.type === 'start') id = event.conversationId;
        events.push(event);
        await onEvent?.(event, id);
      }
    }
    return { status: response.status, events, id };
  };

  const answerConfirm =
    (yes: boolean, device = phone) =>
    async (event: ChatEvent, id: string) => {
      if (event.type !== 'confirm') return;
      const pending = await call('GET', `/api/chat/${id}`, device.headers);
      expect(pending.body).toMatchObject({
        running: true,
        pendingConfirm: { confirmId: event.confirmId },
      });
      const answered = await call('POST', `/api/chat/${id}/confirm`, device.headers, {
        confirmId: event.confirmId,
        confirm: yes,
      });
      expect(answered.status).toBe(204);
    };

  return { ...server, base, setModel, call, chat, answerConfirm, changes, phone, tablet };
};

const types = (events: ChatEvent[]) => events.map(({ type }) => type);
const textOf = (events: ChatEvent[]) =>
  events.flatMap((event) => (event.type === 'text' ? [event.text] : [])).join('');

describe.each<Protocol>(['openai', 'anthropic'])('the chat with a %s model', (protocol) => {
  it('streams the answer in pieces', async () => {
    const model = await fakeModel(protocol, () => ({ text: 'Hello there' }));
    const app = await start();
    await app.setModel(model.settings);
    const { events, id } = await app.chat('hi');
    expect(types(events)).toEqual(['start', 'text', 'text', 'done']);
    expect(textOf(events)).toBe('Hello there');
    expect(events.at(-1)).toMatchObject({
      type: 'done',
      reason: 'answered',
      endpoint: protocol === 'openai' ? 'local' : 'frontier',
    });
    expect((await app.call('GET', `/api/chat/${id}`, app.phone.headers)).body).toEqual({
      conversationId: id,
      running: false,
      entries: [
        { role: 'user', text: 'hi' },
        { role: 'assistant', text: 'Hello there', toolCalls: [] },
      ],
    });
  });

  it('runs a tool call in process and sends its result back', async () => {
    const model = await fakeModel(protocol, (_body, index) =>
      index === 0
        ? { text: 'Checking.', calls: [{ id: 'call_s1', name: 'get_status' }] }
        : { text: 'It is up.' },
    );
    const app = await start();
    await app.setModel(model.settings);
    const { events } = await app.chat('is it up?');
    expect(types(events)).toEqual([
      'start',
      'text',
      'text',
      'tool_call',
      'tool_result',
      'text',
      'text',
      'done',
    ]);
    const result = events.find((event) => event.type === 'tool_result');
    expect(result).toMatchObject({ callId: 'call_s1', tool: 'get_status', isError: false });
    expect(result?.type === 'tool_result' && JSON.parse(result.content)).toMatchObject({
      version: expect.any(String) as string,
    });
    // The second request carries the call and its result.
    expect(model.bodies).toHaveLength(2);
    const second = JSON.parse(model.bodies[1] ?? '{}') as Record<string, unknown>;
    expect(lastSent(second)).toContain('call_s1');
    expect(lastSent(second)).toContain('version');
  });

  it.each([true, false])('asks before a write tool changes anything (yes: %s)', async (yes) => {
    const model = await fakeModel(protocol, (_body, index) =>
      index === 0
        ? { calls: [{ id: 'call_r1', name: 'rename_thing', input: { to: 'B' } }] }
        : { text: 'Done.' },
    );
    const app = await start();
    await app.setModel(model.settings);
    const { events } = await app.chat('rename it to B', { onEvent: app.answerConfirm(yes) });
    expect(types(events)).toEqual([
      'start',
      'tool_call',
      'confirm',
      'confirm_closed',
      'tool_result',
      'text',
      'text',
      'done',
    ]);
    expect(events.find((event) => event.type === 'confirm')).toMatchObject({
      callId: 'call_r1',
      tool: 'rename_thing',
      message: 'Rename the thing to B?',
    });
    expect(events.find((event) => event.type === 'confirm_closed')).toMatchObject({
      outcome: yes ? 'accepted' : 'declined',
    });
    expect(app.changes).toEqual(yes ? ['B'] : []);
    const result = events.find((event) => event.type === 'tool_result');
    expect(result).toMatchObject({
      isError: false,
      content: yes ? '{"renamed":true}' : 'The user did not confirm, so nothing changed.',
    });
  });
});

describe('the chat', () => {
  it('says AI is unavailable when none is set up, and keeps nothing', async () => {
    const app = await start();
    expect((await app.call('GET', '/api/chat/status', app.phone.headers)).body).toEqual({
      available: false,
      reason: 'No AI is set up',
    });
    const { events, id } = await app.chat('hi');
    expect(events).toEqual([
      { type: 'start', conversationId: id },
      { type: 'unavailable', reason: 'No AI is set up' },
      { type: 'done', reason: 'unavailable' },
    ]);
    expect((await app.call('GET', `/api/chat/${id}`, app.phone.headers)).body).toMatchObject({
      entries: [],
    });
  });

  it('says AI is unavailable when the model does not answer', async () => {
    const app = await start();
    // Nothing listens on port 9 of loopback.
    await app.setModel({
      local: { protocol: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'm' },
      fallback: 'none',
    });
    expect((await app.call('GET', '/api/chat/status', app.phone.headers)).body).toEqual({
      available: true,
    });
    const { events } = await app.chat('hi');
    expect(types(events)).toEqual(['start', 'unavailable', 'done']);
    expect(events[1]).toMatchObject({
      reason: expect.stringContaining('could not connect') as string,
    });
  });

  it('stops a model that keeps calling tools', async () => {
    const model = await fakeModel('openai', (_body, index) => ({
      calls: [{ id: `call_${String(index)}`, name: 'get_status' }],
    }));
    const app = await start({ limits: { maxRounds: 3 } });
    await app.setModel(model.settings);
    const { events } = await app.chat('loop');
    expect(model.bodies).toHaveLength(3);
    expect(events.filter((event) => event.type === 'tool_result')).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'round_limit' });
  });

  it('keeps each conversation to the device that started it', async () => {
    const model = await fakeModel('openai', () => ({ text: 'Noted.' }));
    const app = await start();
    await app.setModel(model.settings);
    const first = await app.chat('my name is Sam');
    const second = await app.chat('what is my name?', { conversationId: first.id });
    expect(second.id).toBe(first.id);
    // The model got the whole conversation the second time.
    expect(model.bodies[1]).toContain('my name is Sam');

    const tablet = { device: app.tablet };
    expect((await app.chat('hi', { ...tablet, conversationId: first.id })).status).toBe(404);
    expect((await app.call('GET', `/api/chat/${first.id}`, app.tablet.headers)).status).toBe(404);
    expect(
      (
        await app.call('POST', `/api/chat/${first.id}/confirm`, app.tablet.headers, {
          confirmId: 'x',
          confirm: true,
        })
      ).status,
    ).toBe(404);
    expect((await app.call('DELETE', `/api/chat/${first.id}`, app.tablet.headers)).status).toBe(
      404,
    );

    const own = await app.chat('hi', tablet);
    expect(own.id).not.toBe(first.id);
    expect(model.bodies[2]).not.toContain('Sam');

    expect((await app.call('DELETE', `/api/chat/${first.id}`, app.phone.headers)).status).toBe(204);
    expect((await app.call('GET', `/api/chat/${first.id}`, app.phone.headers)).status).toBe(404);
  });

  it('changes nothing when a confirmation times out', async () => {
    const model = await fakeModel('anthropic', (_body, index) =>
      index === 0
        ? { calls: [{ id: 'call_r1', name: 'rename_thing', input: { to: 'C' } }] }
        : { text: 'OK.' },
    );
    const app = await start({ confirmTimeoutMs: 100 });
    await app.setModel(model.settings);
    const { events, id } = await app.chat('rename it to C');
    expect(events.find((event) => event.type === 'confirm_closed')).toMatchObject({
      outcome: 'timed_out',
    });
    expect(app.changes).toEqual([]);
    // A late answer finds nothing waiting.
    const asked = events.find((event) => event.type === 'confirm');
    const late = await app.call('POST', `/api/chat/${id}/confirm`, app.phone.headers, {
      confirmId: asked?.type === 'confirm' ? asked.confirmId : '',
      confirm: true,
    });
    expect(late.status).toBe(404);
  });

  it('changes nothing when the page leaves while a confirmation waits', async () => {
    const model = await fakeModel('openai', () => ({
      calls: [{ id: 'call_r1', name: 'rename_thing', input: { to: 'D' } }],
    }));
    const app = await start();
    await app.setModel(model.settings);
    const leave = new AbortController();
    const response = await fetch(`${app.base}/api/chat`, {
      method: 'POST',
      headers: { ...app.phone.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'rename it to D' }),
      signal: leave.signal,
    });
    const decoder = new TextDecoder();
    let seen = '';
    const reader = response.body?.getReader();
    while (!seen.includes('"type":"confirm"')) {
      const read = await reader?.read();
      if (!read || read.done) break;
      seen += decoder.decode(read.value as Uint8Array);
    }
    const id = /"conversationId":"([^"]+)"/.exec(seen)?.[1] ?? '';
    leave.abort();
    await reader?.cancel().catch(() => undefined);
    for (let tries = 0; tries < 100; tries += 1) {
      const state = await app.call('GET', `/api/chat/${id}`, app.phone.headers);
      if (!(state.body as { running: boolean }).running) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const state = await app.call('GET', `/api/chat/${id}`, app.phone.headers);
    expect(state.body).toMatchObject({ running: false });
    expect(app.changes).toEqual([]);
    // The call has a result, so the conversation can go on.
    expect(JSON.stringify(state.body)).toContain('Not run: the user left the chat.');
  });

  it('never sends TMDB data to the model', async () => {
    const model = await fakeModel('anthropic', (_body, index) => {
      if (index === 0) return { calls: [{ id: 'call_l1', name: 'get_library', input: {} }] };
      if (index === 1) return { calls: [{ id: 'call_l2', name: 'leaky_tool' }] };
      if (index === 2) return { calls: [{ id: 'call_l3', name: 'misfit_tool' }] };
      return { text: 'You have one film.' };
    });
    const app = await start();
    await app.setModel(model.settings);
    // A film whose name, overview and alternative titles came from TMDB.
    app.database.titles.create({
      mediaType: 'film',
      title: 'Zyxquorp Rising',
      year: 2031,
      runtimeMinutes: 120,
      overview: 'Zyxquorp Rising is a heist film',
      alternativeTitles: ['Zyxquorp Rises'],
      externalIds: { tmdb: '987654' },
      monitored: true,
      waitForMatch: false,
    });
    const { events } = await app.chat('what films do I have?');
    expect(events.at(-1)).toMatchObject({ type: 'done', reason: 'answered' });
    const library = events.find(
      (event) => event.type === 'tool_result' && event.tool === 'get_library',
    );
    expect(library).toMatchObject({
      isError: false,
      content: expect.stringContaining('"type":"film"') as string,
    });
    const leaky = events.find(
      (event) => event.type === 'tool_result' && event.tool === 'leaky_tool',
    );
    expect(leaky).toMatchObject({
      isError: true,
      content: 'leaky_tool could not answer. The server log says why.',
    });
    const misfit = events.find(
      (event) => event.type === 'tool_result' && event.tool === 'misfit_tool',
    );
    expect(misfit).toMatchObject({
      isError: true,
      content: 'misfit_tool could not answer. The server log says why.',
    });
    expect(model.bodies).toHaveLength(4);
    for (const body of model.bodies) {
      expect(body).not.toMatch(/zyxquorp/i);
      expect(body).not.toContain('987654');
    }
    expect(app.lines.join('\n')).toContain('TMDB data at content.0.text.overview');
  });
});
