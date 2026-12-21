import type { ChatDoneReason, ChatEvent } from '@arrhub/contracts';
import { scrubText } from '../client/scrub.js';
import type { ChatMessage, ChatModel, ChatToolCall, ChatToolSpec } from './types.js';

/** What a tool gave back, in words the model reads. */
export interface ChatToolOutcome {
  content: string;
  isError: boolean;
}

export interface ChatLoopOptions {
  /** Undefined when no AI is set up. */
  model: ChatModel | undefined;
  /** Written in code. Never library titles or anything else from TMDB. */
  system: string;
  /** The conversation so far. The loop adds this turn's messages to it. */
  messages: ChatMessage[];
  /** The user's own words. */
  userText: string;
  tools: readonly ChatToolSpec[];
  /** Runs one call. Rejects only when aborted; a failure is an outcome with `isError`. */
  runTool: (call: ChatToolCall, signal: AbortSignal) => Promise<ChatToolOutcome>;
  emit: (event: ChatEvent) => void;
  signal: AbortSignal;
  limits?: Partial<ChatLimits>;
}

export interface ChatLimits {
  /** Answers of the model for one message of the user. Tools called in the last are not run. */
  maxRounds: number;
  /** The most characters of conversation sent to the model, counted roughly as JSON. */
  maxContextChars: number;
  /** The most messages sent to the model. */
  maxContextMessages: number;
  /** A tool result is cut to this many characters. */
  maxToolResultChars: number;
}

export const defaultChatLimits: ChatLimits = {
  maxRounds: 8,
  maxContextChars: 60_000,
  maxContextMessages: 60,
  maxToolResultChars: 12_000,
};

const sizeOf = (message: ChatMessage): number => {
  switch (message.role) {
    case 'user':
      return message.text.length + 20;
    case 'tool':
      return message.content.length + message.callId.length + 40;
    case 'assistant':
      return (
        message.text.length +
        JSON.stringify(message.toolCalls).length +
        // Thinking blocks are sent back too.
        (message.anthropicContent ? JSON.stringify(message.anthropicContent).length / 2 : 0) +
        20
      );
  }
};

/**
 * The end of the conversation that fits the limits, starting at a message of the user, so a tool
 * result is never sent without its call. The current turn is always kept whole.
 */
export const fitContext = (
  messages: readonly ChatMessage[],
  {
    maxContextChars,
    maxContextMessages,
  }: Pick<ChatLimits, 'maxContextChars' | 'maxContextMessages'>,
): ChatMessage[] => {
  const starts = messages.flatMap((message, index) => (message.role === 'user' ? [index] : []));
  const last = starts.at(-1);
  if (last === undefined) return [];
  let size = 0;
  let from = last;
  let index = messages.length;
  for (const start of starts.reverse()) {
    for (; index > start; index -= 1) size += sizeOf(messages[index - 1] as ChatMessage);
    if (
      start !== last &&
      (size > maxContextChars || messages.length - start > maxContextMessages)
    ) {
      break;
    }
    from = start;
  }
  return messages.slice(from);
};

const cut = (text: string, max: number) =>
  text.length <= max
    ? text
    : `${text.slice(0, max)}\n[cut: ${String(text.length - max)} more characters]`;

/**
 * One turn of a chat: the user's message, then the model's answer, running the tools it calls and
 * asking again, up to `maxRounds` answers. Streams what happens through `emit`, ending with
 * `done`. Tool results are scrubbed of keys, links and folders before the model or the UI sees
 * them. Every tool call in the conversation gets a result, so it can always be sent again.
 */
export const runChatTurn = async ({
  model,
  system,
  messages,
  userText,
  tools,
  runTool,
  emit,
  signal,
  limits = {},
}: ChatLoopOptions): Promise<ChatDoneReason> => {
  const { maxRounds, maxContextChars, maxContextMessages, maxToolResultChars } = {
    ...defaultChatLimits,
    ...limits,
  };
  // A function, as the signal changes while the turn waits.
  const stopped = () => signal.aborted;
  const turnStart = messages.length;
  messages.push({ role: 'user', text: userText });
  // An unanswered message would only confuse the next turn.
  const forgetTurn = () => messages.splice(turnStart);

  const done = (
    reason: ChatDoneReason,
    by?: { endpoint: 'local' | 'frontier'; model: string },
  ): ChatDoneReason => {
    emit({ type: 'done', reason, ...by });
    return reason;
  };

  if (!model) {
    forgetTurn();
    emit({ type: 'unavailable', reason: 'No AI is set up' });
    return done('unavailable');
  }

  /** Gives every call without a result one, so the conversation stays whole. The UI isn't told. */
  const closeCalls = (calls: readonly ChatToolCall[], why: string) => {
    const answered = new Set(
      messages.flatMap((message) => (message.role === 'tool' ? [message.callId] : [])),
    );
    for (const call of calls) {
      if (answered.has(call.id)) continue;
      messages.push({
        role: 'tool',
        callId: call.id,
        name: call.name,
        content: why,
        isError: true,
      });
    }
  };

  let by: { endpoint: 'local' | 'frontier'; model: string } | undefined;
  for (let round = 1; ; round += 1) {
    let answer;
    try {
      answer = await model.chat(
        {
          system,
          messages: fitContext(messages, { maxContextChars, maxContextMessages }),
          tools,
        },
        {
          signal,
          onText: (text) => {
            emit({ type: 'text', text });
          },
        },
      );
    } catch (error) {
      if (!stopped()) throw error;
      if (round === 1) forgetTurn();
      return done('stopped', by);
    }
    if (!answer.reachable) {
      if (round === 1) forgetTurn();
      if (answer.cutOff) {
        emit({ type: 'error', message: answer.reason });
        return done('failed', by);
      }
      emit({ type: 'unavailable', reason: answer.reason });
      return done('unavailable', by);
    }
    by = { endpoint: answer.endpoint, model: answer.model };
    const { turn } = answer;
    messages.push({
      role: 'assistant',
      text: turn.text,
      toolCalls: turn.toolCalls,
      ...(turn.anthropicContent && { anthropicContent: turn.anthropicContent }),
    });
    if (turn.toolCalls.length === 0) return done('answered', by);

    if (round >= maxRounds) {
      closeCalls(
        turn.toolCalls,
        `Not run: the limit of ${String(maxRounds)} answers for one message was reached. ` +
          'Tell the user what you found so far.',
      );
      return done('round_limit', by);
    }

    for (const call of turn.toolCalls) {
      if (stopped()) break;
      emit({ type: 'tool_call', callId: call.id, tool: call.name, input: call.input });
      let outcome: ChatToolOutcome;
      try {
        outcome = await runTool(call, signal);
      } catch (error) {
        if (!stopped()) throw error;
        break;
      }
      const content = cut(scrubText(outcome.content), maxToolResultChars);
      messages.push({
        role: 'tool',
        callId: call.id,
        name: call.name,
        content,
        isError: outcome.isError,
      });
      emit({
        type: 'tool_result',
        callId: call.id,
        tool: call.name,
        isError: outcome.isError,
        content,
      });
    }
    if (stopped()) {
      closeCalls(turn.toolCalls, 'Not run: the user left the chat.');
      return done('stopped', by);
    }
  }
};
