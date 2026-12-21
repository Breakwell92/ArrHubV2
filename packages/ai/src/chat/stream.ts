import { randomUUID } from 'node:crypto';
import {
  anthropicMaxTokens,
  apiRoot,
  codeOf,
  EndpointError,
  errorFor,
  headersFor,
} from '../client/endpoint.js';
import type { AiEndpoint } from '../client/endpoint.js';
import { readSse } from './sse.js';
import type { ChatMessage, ChatRequest, ChatStop, ChatToolCall, ChatTurn } from './types.js';

/*
 * One streamed answer from a model, with tools, in either API style:
 *
 * - OpenAI-compatible chat completions: `tools` of `{ type: 'function', function }`, answers with
 *   `delta.content` and `delta.tool_calls` pieces by index, results as `role: 'tool'` messages.
 * - Anthropic Messages: `tools` with `input_schema`, answers as content blocks with `text_delta`
 *   and `input_json_delta` pieces, results as `tool_result` blocks in the next user message.
 */

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Anthropic allows these in a tool use id, and OpenAI's ids fit them too.
const idPattern = /^[A-Za-z0-9_-]{1,64}$/;

/** An id both API styles take, so a conversation can move from one model to the other. */
export const toolCallId = (id: unknown): string =>
  typeof id === 'string' && idPattern.test(id) ? id : `call_${randomUUID().replaceAll('-', '')}`;

const readInput = (text: string): Pick<ChatToolCall, 'input' | 'invalidInput'> => {
  if (text.trim() === '') return { input: {} };
  try {
    const value: unknown = JSON.parse(text);
    if (isRecord(value)) return { input: value };
  } catch {
    // Told to the model below.
  }
  return { input: {}, invalidInput: 'The arguments were not a JSON object.' };
};

const toolResultText = (content: string) => (content === '' ? '(no output)' : content);

// --- OpenAI-compatible --------------------------------------------------------------------------

const openAiMessages = (system: string, messages: readonly ChatMessage[]): Json[] => [
  { role: 'system', content: system },
  ...messages.map((message): Json => {
    switch (message.role) {
      case 'user':
        return { role: 'user', content: message.text };
      case 'tool':
        return {
          role: 'tool',
          tool_call_id: message.callId,
          content: toolResultText(message.content),
        };
      case 'assistant':
        return {
          role: 'assistant',
          content: message.text === '' ? null : message.text,
          ...(message.toolCalls.length > 0 && {
            tool_calls: message.toolCalls.map(({ id, name, input }) => ({
              id,
              type: 'function',
              function: { name, arguments: JSON.stringify(input) },
            })),
          }),
        };
    }
  }),
];

export const openAiChatBody = (endpoint: AiEndpoint, request: ChatRequest): Json => ({
  model: endpoint.model,
  messages: openAiMessages(request.system, request.messages),
  ...(request.tools.length > 0 && {
    tools: request.tools.map(({ name, description, inputSchema }) => ({
      type: 'function',
      function: { name, description, parameters: inputSchema },
    })),
  }),
  stream: true,
});

/**
 * Hides `<think>` sections, which local models may write into their answer's text. A tag may be
 * split across pieces, so the end of a piece that could start one waits for the next.
 */
export const createThinkFilter = () => {
  let inside = false;
  let pending = '';
  let started = false;
  const visible = (text: string) => {
    const shown = started ? text : text.trimStart();
    if (shown !== '') started = true;
    return shown;
  };
  return {
    push(piece: string): string {
      let text = pending + piece;
      pending = '';
      let out = '';
      for (;;) {
        const tag = inside ? '</think>' : '<think>';
        const at = text.indexOf(tag);
        if (at >= 0) {
          if (!inside) out += visible(text.slice(0, at));
          text = text.slice(at + tag.length);
          inside = !inside;
          continue;
        }
        let keep = 0;
        for (let length = Math.min(tag.length - 1, text.length); length > 0; length -= 1) {
          if (tag.startsWith(text.slice(-length))) {
            keep = length;
            break;
          }
        }
        if (!inside) out += visible(text.slice(0, text.length - keep));
        pending = text.slice(text.length - keep);
        return out;
      }
    },
    end(): string {
      const rest = inside ? '' : visible(pending);
      pending = '';
      return rest;
    },
  };
};

const openAiStop = (reason: unknown, calls: number): ChatStop => {
  if (calls > 0) return 'tool_calls';
  if (reason === 'length') return 'length';
  if (reason === 'content_filter') return 'refusal';
  return 'end';
};

interface PartialCall {
  id: unknown;
  name: string;
  arguments: string;
}

const finishCalls = (calls: Map<number, PartialCall>): ChatToolCall[] =>
  [...calls.entries()]
    .sort(([left], [right]) => left - right)
    .filter(([, call]) => call.name !== '')
    .map(([, call]) => ({
      id: toolCallId(call.id),
      name: call.name,
      ...readInput(call.arguments),
    }));

const addCallPieces = (calls: Map<number, PartialCall>, pieces: unknown) => {
  if (!Array.isArray(pieces)) return;
  pieces.forEach((piece: unknown, position) => {
    if (!isRecord(piece)) return;
    const index = typeof piece.index === 'number' ? piece.index : position;
    const call = calls.get(index) ?? { id: undefined, name: '', arguments: '' };
    if (typeof piece.id === 'string' && piece.id !== '') call.id = piece.id;
    const fn = isRecord(piece.function) ? piece.function : {};
    if (typeof fn.name === 'string') call.name += fn.name;
    if (typeof fn.arguments === 'string') call.arguments += fn.arguments;
    // Some servers send the arguments as an object.
    else if (isRecord(fn.arguments)) call.arguments = JSON.stringify(fn.arguments);
    calls.set(index, call);
  });
};

const readOpenAi = async (
  response: Response,
  onText: (text: string) => void,
  onBytes: () => void,
): Promise<ChatTurn> => {
  const filter = createThinkFilter();
  const calls = new Map<number, PartialCall>();
  let text = '';
  let reason: unknown;
  const add = (piece: string) => {
    const shown = filter.push(piece);
    if (shown !== '') {
      text += shown;
      onText(shown);
    }
  };

  if (!isEventStream(response)) {
    // A server that answered whole, though asked to stream.
    const body = await readJsonBody(response);
    const choices = isRecord(body) ? body.choices : undefined;
    const first: unknown = Array.isArray(choices) ? choices[0] : undefined;
    const message = isRecord(first) && isRecord(first.message) ? first.message : undefined;
    if (!isRecord(first) || !message) {
      throw new EndpointError('bad', 'it answered with something other than a chat answer');
    }
    if (typeof message.content === 'string') add(message.content);
    addCallPieces(calls, message.tool_calls);
    reason = first.finish_reason;
  } else if (response.body) {
    for await (const { data } of readSse(response.body, onBytes)) {
      if (data.trim() === '[DONE]') break;
      let chunk: unknown;
      try {
        chunk = JSON.parse(data);
      } catch {
        throw new EndpointError('bad', 'it streamed something other than JSON');
      }
      if (!isRecord(chunk)) continue;
      if (chunk.error !== undefined) {
        throw new EndpointError('down', 'it reported an error part way through its answer');
      }
      const choices = Array.isArray(chunk.choices) ? (chunk.choices as unknown[]) : [];
      const choice = choices.find(
        (entry): entry is Json => isRecord(entry) && (entry.index ?? 0) === 0,
      );
      if (!choice) continue;
      const delta = isRecord(choice.delta) ? choice.delta : {};
      if (typeof delta.content === 'string') add(delta.content);
      addCallPieces(calls, delta.tool_calls);
      if (choice.finish_reason !== null && choice.finish_reason !== undefined) {
        reason = choice.finish_reason;
      }
    }
  }
  const rest = filter.end();
  if (rest !== '') {
    text += rest;
    onText(rest);
  }
  const toolCalls = finishCalls(calls);
  return { text, toolCalls, stop: openAiStop(reason, toolCalls.length) };
};

// --- Anthropic ----------------------------------------------------------------------------------

/** The blocks of an assistant message, unchanged when Anthropic wrote it. */
const anthropicAssistant = (message: Extract<ChatMessage, { role: 'assistant' }>): Json[] => {
  if (message.anthropicContent) return [...message.anthropicContent];
  return [
    ...(message.text === '' ? [] : [{ type: 'text', text: message.text }]),
    ...message.toolCalls.map(({ id, name, input }) => ({ type: 'tool_use', id, name, input })),
  ];
};

/**
 * Anthropic's messages: tool results go in a user message, first, and messages of one role in a
 * row become one. An assistant message without content is left out.
 */
const anthropicMessages = (messages: readonly ChatMessage[]): Json[] => {
  const result: { role: 'user' | 'assistant'; content: Json[] }[] = [];
  const add = (role: 'user' | 'assistant', content: Json[]) => {
    if (content.length === 0) return;
    const last = result.at(-1);
    if (last?.role === role) last.content.push(...content);
    else result.push({ role, content });
  };
  for (const message of messages) {
    switch (message.role) {
      case 'user':
        add('user', [{ type: 'text', text: message.text }]);
        break;
      case 'tool':
        add('user', [
          {
            type: 'tool_result',
            tool_use_id: message.callId,
            content: toolResultText(message.content),
            ...(message.isError && { is_error: true }),
          },
        ]);
        break;
      case 'assistant':
        add('assistant', anthropicAssistant(message));
        break;
    }
  }
  // Results first in each user message, as the API asks.
  for (const entry of result) {
    if (entry.role !== 'user') continue;
    entry.content.sort(
      (left, right) => Number(right.type === 'tool_result') - Number(left.type === 'tool_result'),
    );
  }
  return result;
};

export const anthropicChatBody = (endpoint: AiEndpoint, request: ChatRequest): Json => ({
  model: endpoint.model,
  max_tokens: anthropicMaxTokens,
  system: request.system,
  messages: anthropicMessages(request.messages),
  ...(request.tools.length > 0 && {
    tools: request.tools.map(({ name, description, inputSchema }) => ({
      name,
      description,
      input_schema: inputSchema,
    })),
  }),
  stream: true,
});

const anthropicStop = (reason: unknown, calls: number): ChatStop => {
  if (reason === 'tool_use' || (calls > 0 && reason !== 'max_tokens')) return 'tool_calls';
  if (reason === 'max_tokens') return 'length';
  if (reason === 'refusal') return 'refusal';
  return 'end';
};

interface Block {
  value: Json;
  json: string;
}

const anthropicTurn = (blocks: Json[], reason: unknown): ChatTurn => {
  const toolCalls: ChatToolCall[] = [];
  // Blocks go back as they came, but with ids both API styles take.
  // An empty text block would be refused when sent back.
  const kept = blocks.filter((block) => !(block.type === 'text' && !block.text));
  const content = kept.map((block) => {
    if (block.type !== 'tool_use' || typeof block.name !== 'string') return block;
    const id = toolCallId(block.id);
    toolCalls.push({ id, name: block.name, input: isRecord(block.input) ? block.input : {} });
    return { ...block, id };
  });
  const text = blocks
    .flatMap((block) =>
      block.type === 'text' && typeof block.text === 'string' ? [block.text] : [],
    )
    .join('');
  return {
    text,
    toolCalls,
    stop: anthropicStop(reason, toolCalls.length),
    anthropicContent: content,
  };
};

const readAnthropic = async (
  response: Response,
  onText: (text: string) => void,
  onBytes: () => void,
): Promise<ChatTurn> => {
  if (!isEventStream(response)) {
    const body = await readJsonBody(response);
    if (!isRecord(body) || !Array.isArray(body.content)) {
      throw new EndpointError('bad', 'it answered with something other than a message');
    }
    const blocks = (body.content as unknown[]).filter(isRecord);
    const turn = anthropicTurn(blocks, body.stop_reason);
    if (turn.text !== '') onText(turn.text);
    return turn;
  }
  const blocks = new Map<number, Block>();
  let reason: unknown;
  if (response.body) {
    for await (const { data } of readSse(response.body, onBytes)) {
      let event: unknown;
      try {
        event = JSON.parse(data);
      } catch {
        throw new EndpointError('bad', 'it streamed something other than JSON');
      }
      if (!isRecord(event)) continue;
      const index = typeof event.index === 'number' ? event.index : -1;
      switch (event.type) {
        case 'error':
          throw new EndpointError('down', 'it reported an error part way through its answer');
        case 'content_block_start':
          if (isRecord(event.content_block)) {
            blocks.set(index, { value: { ...event.content_block }, json: '' });
          }
          break;
        case 'content_block_delta': {
          const block = blocks.get(index);
          const delta = isRecord(event.delta) ? event.delta : {};
          if (!block) break;
          if (delta.type === 'text_delta' && typeof delta.text === 'string') {
            block.value.text = `${typeof block.value.text === 'string' ? block.value.text : ''}${delta.text}`;
            if (delta.text !== '') onText(delta.text);
          } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            block.json += delta.partial_json;
          } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            block.value.thinking = `${typeof block.value.thinking === 'string' ? block.value.thinking : ''}${delta.thinking}`;
          } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string') {
            block.value.signature = delta.signature;
          }
          break;
        }
        case 'content_block_stop': {
          const block = blocks.get(index);
          if (block?.value.type === 'tool_use' && block.json !== '') {
            const { input } = readInput(block.json);
            block.value.input = input;
          }
          break;
        }
        case 'message_delta':
          if (isRecord(event.delta) && event.delta.stop_reason !== undefined) {
            reason = event.delta.stop_reason;
          }
          break;
        default:
          // message_start, ping, message_stop and types added later.
          break;
      }
    }
  }
  const ordered = [...blocks.entries()].sort(([left], [right]) => left - right);
  return anthropicTurn(
    ordered.map(([, block]) => block.value),
    reason,
  );
};

// --- Both ---------------------------------------------------------------------------------------

const isEventStream = (response: Response) =>
  (response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream');

const readJsonBody = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    throw new EndpointError('bad', 'it answered with something other than JSON');
  }
};

export interface StreamChatOptions {
  signal: AbortSignal;
  onText: (text: string) => void;
  /** Called as bytes arrive, to restart an idle timer. */
  onBytes?: () => void;
}

/**
 * Asks one endpoint for one answer, streamed. Rejects with an `EndpointError`, or with the
 * signal's reason when it is aborted. The error never holds the address or the key.
 */
export const streamChat = async (
  endpoint: AiEndpoint,
  request: ChatRequest,
  { signal, onText, onBytes = () => undefined }: StreamChatOptions,
): Promise<ChatTurn> => {
  const anthropic = endpoint.protocol === 'anthropic';
  const body = anthropic ? anthropicChatBody(endpoint, request) : openAiChatBody(endpoint, request);
  let response: Response;
  try {
    response = await fetch(
      `${apiRoot(endpoint.baseUrl)}${anthropic ? '/messages' : '/chat/completions'}`,
      {
        method: 'POST',
        headers: { ...headersFor(endpoint), accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal,
      },
    );
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    throw new EndpointError('down', `could not connect${codeOf(error)}`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw errorFor(response.status);
  }
  onBytes();
  try {
    return anthropic
      ? await readAnthropic(response, onText, onBytes)
      : await readOpenAi(response, onText, onBytes);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof EndpointError) throw error;
    throw new EndpointError('down', 'the connection broke part way through its answer');
  }
};
