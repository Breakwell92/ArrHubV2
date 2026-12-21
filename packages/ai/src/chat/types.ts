import type { AiReachable, AiUnreachable } from '@arrhub/contracts';

/** A call the model made. `input` is `{}` when its arguments weren't a JSON object. */
export interface ChatToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  /** Set when the arguments couldn't be read, to tell the model so. */
  invalidInput?: string;
}

/**
 * One message of a conversation, the same for both API styles. Nothing from TMDB may be in one:
 * the user's own words, the model's answers, and tool results that passed the TMDB check.
 */
export type ChatMessage =
  | { role: 'user'; text: string }
  | {
      role: 'assistant';
      text: string;
      toolCalls: ChatToolCall[];
      /**
       * Anthropic's content blocks as they came, thinking included. Its API wants them back
       * unchanged after a tool call. Other servers use `text` and `toolCalls`.
       */
      anthropicContent?: readonly Record<string, unknown>[];
    }
  | { role: 'tool'; callId: string; name: string; content: string; isError: boolean };

/** A tool as the model sees it. */
export interface ChatToolSpec {
  name: string;
  description: string;
  /** A JSON schema of an object. */
  inputSchema: Record<string, unknown>;
}

export interface ChatRequest {
  system: string;
  messages: readonly ChatMessage[];
  tools: readonly ChatToolSpec[];
}

/**
 * - `end`: the answer is complete.
 * - `tool_calls`: it wants tools run.
 * - `length`: it ran out of tokens.
 * - `refusal`: it, or a filter, refused.
 */
export type ChatStop = 'end' | 'tool_calls' | 'length' | 'refusal';

/** One answer of the model: its text, the tools it calls, and why it stopped. */
export interface ChatTurn {
  text: string;
  toolCalls: ChatToolCall[];
  stop: ChatStop;
  anthropicContent?: Record<string, unknown>[];
}

export interface ChatCallOptions {
  signal?: AbortSignal;
  /** Each piece of the answer's text as it streams in. */
  onText?: (text: string) => void;
}

/**
 * No model answered (`cutOff: false`), so another may be asked, or one stopped part way through
 * its answer (`cutOff: true`), after some of it was shown.
 */
export type ChatAnswer = (AiReachable & { turn: ChatTurn }) | (AiUnreachable & { cutOff: boolean });

/** What can hold a chat: `HttpAiClient` does. */
export interface ChatModel {
  /** Having no AI is an ordinary answer, so this rejects only when aborted. */
  chat(request: ChatRequest, options?: ChatCallOptions): Promise<ChatAnswer>;
}

export const isChatModel = (value: unknown): value is ChatModel =>
  typeof value === 'object' &&
  value !== null &&
  'chat' in value &&
  typeof value.chat === 'function';
