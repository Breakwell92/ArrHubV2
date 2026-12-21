import type { ChatEvent } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { fitContext, runChatTurn } from './loop.js';
import type { ChatToolOutcome } from './loop.js';
import type { ChatAnswer, ChatMessage, ChatModel, ChatRequest, ChatTurn } from './types.js';

/** A model that answers with each turn in order, and keeps what it was asked. */
const scripted = (turns: (ChatTurn | ChatAnswer)[]) => {
  const asked: ChatRequest[] = [];
  const model: ChatModel = {
    chat: (request, options) => {
      asked.push(structuredClone(request));
      const next = turns[asked.length - 1];
      if (!next) throw new Error('no more turns');
      if ('reachable' in next) return Promise.resolve(next);
      if (next.text) options?.onText?.(next.text);
      return Promise.resolve({ reachable: true, endpoint: 'local', model: 'm', turn: next });
    },
  };
  return { model, asked };
};

const say = (text: string): ChatTurn => ({ text, toolCalls: [], stop: 'end' });
const call = (id: string, name = 'get_status', input = {}): ChatTurn => ({
  text: '',
  toolCalls: [{ id, name, input }],
  stop: 'tool_calls',
});

const run = async (
  model: ChatModel | undefined,
  messages: ChatMessage[] = [],
  runTool: (name: string) => Promise<ChatToolOutcome> = () =>
    Promise.resolve({ content: '{"ok":true}', isError: false }),
  options: { signal?: AbortSignal; maxRounds?: number } = {},
) => {
  const events: ChatEvent[] = [];
  const reason = await runChatTurn({
    model,
    system: 'system',
    messages,
    userText: 'hello',
    tools: [],
    runTool: (call) => runTool(call.name),
    emit: (event) => events.push(event),
    signal: options.signal ?? new AbortController().signal,
    limits: { maxRounds: options.maxRounds ?? 8 },
  });
  return { reason, events, messages };
};

describe('runChatTurn', () => {
  it('streams an answer and keeps the turn', async () => {
    const { model } = scripted([say('Hi there')]);
    const { reason, events, messages } = await run(model);
    expect(reason).toBe('answered');
    expect(events).toEqual([
      { type: 'text', text: 'Hi there' },
      { type: 'done', reason: 'answered', endpoint: 'local', model: 'm' },
    ]);
    expect(messages).toEqual([
      { role: 'user', text: 'hello' },
      { role: 'assistant', text: 'Hi there', toolCalls: [] },
    ]);
  });

  it('runs a tool, scrubs its result, and asks again with it', async () => {
    const { model, asked } = scripted([call('c1'), say('All good')]);
    const { events } = await run(model, [], () =>
      Promise.resolve({ content: 'saved in D:\\Media\\Films\\a.mkv', isError: false }),
    );
    expect(events.map(({ type }) => type)).toEqual(['tool_call', 'tool_result', 'text', 'done']);
    expect(events[1]).toEqual({
      type: 'tool_result',
      callId: 'c1',
      tool: 'get_status',
      isError: false,
      content: 'saved in a.mkv',
    });
    expect(asked[1]?.messages.at(-1)).toEqual({
      role: 'tool',
      callId: 'c1',
      name: 'get_status',
      content: 'saved in a.mkv',
      isError: false,
    });
  });

  it('stops at the round limit, answering the last calls without running them', async () => {
    const { model, asked } = scripted([call('c1'), call('c2'), call('c3')]);
    let runs = 0;
    const { reason, messages } = await run(
      model,
      [],
      () => {
        runs += 1;
        return Promise.resolve({ content: 'ok', isError: false });
      },
      { maxRounds: 3 },
    );
    expect(reason).toBe('round_limit');
    expect(asked).toHaveLength(3);
    expect(runs).toBe(2);
    expect(messages.at(-1)).toMatchObject({ role: 'tool', callId: 'c3', isError: true });
  });

  it('says AI is unavailable, and forgets the message', async () => {
    const none = await run(undefined);
    expect(none.events).toEqual([
      { type: 'unavailable', reason: 'No AI is set up' },
      { type: 'done', reason: 'unavailable' },
    ]);
    expect(none.messages).toEqual([]);

    const { model } = scripted([
      { reachable: false, reason: 'The local model: down', cutOff: false },
    ]);
    const down = await run(model);
    expect(down.reason).toBe('unavailable');
    expect(down.events[0]).toEqual({ type: 'unavailable', reason: 'The local model: down' });
  });

  it('says when an answer was cut off', async () => {
    const { model } = scripted([{ reachable: false, reason: 'broke', cutOff: true }]);
    const { reason, events } = await run(model);
    expect(reason).toBe('failed');
    expect(events[0]).toEqual({ type: 'error', message: 'broke' });
  });

  it('gives every call a result when the turn is stopped', async () => {
    const { model } = scripted([
      {
        text: '',
        toolCalls: [
          { id: 'a', name: 't', input: {} },
          { id: 'b', name: 't', input: {} },
        ],
        stop: 'tool_calls',
      },
    ]);
    const stop = new AbortController();
    const { reason, messages } = await run(
      model,
      [],
      () => {
        stop.abort();
        return Promise.reject(new Error('aborted'));
      },
      { signal: stop.signal },
    );
    expect(reason).toBe('stopped');
    expect(
      messages.filter(({ role }) => role === 'tool').map((m) => m.role === 'tool' && m.callId),
    ).toEqual(['a', 'b']);
  });
});

describe('fitContext', () => {
  const turn = (n: number): ChatMessage[] => [
    { role: 'user', text: `question ${String(n)}`.padEnd(100, '.') },
    { role: 'assistant', text: '', toolCalls: [{ id: `c${String(n)}`, name: 't', input: {} }] },
    { role: 'tool', callId: `c${String(n)}`, name: 't', content: 'x'.repeat(100), isError: false },
    { role: 'assistant', text: 'answer', toolCalls: [] },
  ];
  const messages = [...turn(1), ...turn(2), ...turn(3)];

  it('keeps whole turns from the end, starting at a user message', () => {
    const fitted = fitContext(messages, { maxContextChars: 700, maxContextMessages: 100 });
    expect(fitted[0]).toEqual(messages[4]);
    expect(fitted).toHaveLength(8);
    expect(fitContext(messages, { maxContextChars: 10_000, maxContextMessages: 5 })).toHaveLength(
      4,
    );
  });

  it('always keeps the last turn', () => {
    expect(fitContext(messages, { maxContextChars: 1, maxContextMessages: 1 })).toEqual(turn(3));
  });
});
