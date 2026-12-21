import type { ChatToolCall, ChatToolOutcome, ChatToolSpec } from '@arrhub/ai';
import type { Client } from '@arrhub/contracts/client';
import { checkOutput, errorReply, findTmdbData } from '@arrhub/mcp';
import type { Tool, ToolContext, ToolReply } from '@arrhub/mcp';
import { z } from 'zod';

/*
 * The MCP tools, called in process for the chat: the same tool files, the same checks of their
 * input, and the same TMDB check of every answer as the /mcp endpoint makes. Not over HTTP, as
 * the chat runs inside the server.
 *
 * A write tool asks to confirm through MCP elicitation: its first answer is a request for input.
 * The chat shows that to the person, and on a yes calls the tool again with the same input and
 * the answer, as an MCP client would. On a no, a timeout or a closed page, the tool isn't called
 * again, so nothing changes.
 */

/** Asks the person to confirm. Resolves true only on a yes. */
export type AskPerson = (question: {
  tool: string;
  callId: string;
  message: string;
}) => Promise<boolean>;

export interface ChatTools {
  specs: ChatToolSpec[];
  run: (call: ChatToolCall, signal: AbortSignal, ask: AskPerson) => Promise<ChatToolOutcome>;
}

export interface ChatToolsOptions {
  tools: readonly Tool[];
  api: Client;
  /** Hears about tool failures and blocked answers. Never gets the answer itself. */
  onError?: (error: Error, tool: string) => void;
}

/** How many times one call may ask before it is given up. No tool asks more than once now. */
const maxAsks = 3;

export const declined = 'The user did not confirm, so nothing changed.';

const inputSchemaOf = (tool: Tool): Record<string, unknown> => {
  if (!tool.input) return { type: 'object', properties: {} };
  const schema = z.toJSONSchema(tool.input, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  delete schema.$schema;
  return schema;
};

type ServerContext = ToolContext['mcp'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A request for a yes or no: an elicitation whose form is one true or false field. */
const yesNoQuestion = (request: unknown): { message: string; field: string } | undefined => {
  if (!isRecord(request) || request.method !== 'elicitation/create') return undefined;
  const params = isRecord(request.params) ? request.params : {};
  if (params.mode !== undefined && params.mode !== 'form') return undefined;
  const schema = isRecord(params.requestedSchema) ? params.requestedSchema : {};
  const properties = isRecord(schema.properties) ? Object.entries(schema.properties) : [];
  const [only] = properties;
  if (properties.length !== 1 || !only || !isRecord(only[1]) || only[1].type !== 'boolean') {
    return undefined;
  }
  if (typeof params.message !== 'string') return undefined;
  return { message: params.message, field: only[0] };
};

interface InputRequired {
  resultType: 'input_required';
  inputRequests?: Record<string, unknown>;
  requestState?: string;
}

const isInputRequired = (reply: ToolReply): reply is ToolReply & InputRequired =>
  (reply as { resultType?: unknown }).resultType === 'input_required';

/** The text of a result, as the model reads it. */
const textOf = (reply: ToolReply): ChatToolOutcome => {
  const content = 'content' in reply && Array.isArray(reply.content) ? reply.content : [];
  const texts = content.flatMap((item) =>
    isRecord(item) && item.type === 'text' && typeof item.text === 'string' ? [item.text] : [],
  );
  const skipped = content.length - texts.length;
  const text = [...texts, ...(skipped > 0 ? [`[${String(skipped)} parts that aren't text]`] : [])];
  return { content: text.join('\n'), isError: 'isError' in reply && reply.isError === true };
};

/**
 * What a tool's `mcp` context needs here: the abort signal, the answers to its requests for
 * input, and the state it asked to have back. Tools use nothing else of it.
 */
const contextFor = (
  signal: AbortSignal,
  inputResponses: Record<string, unknown> | undefined,
  requestState: string | undefined,
): ServerContext => {
  const unsupported = () => Promise.reject(new Error('The chat can only ask yes or no'));
  return {
    sessionId: undefined,
    mcpReq: {
      id: 0,
      method: 'tools/call',
      _meta: undefined,
      signal,
      ...(inputResponses && { inputResponses }),
      requestState: () => requestState,
      send: unsupported,
      notify: () => Promise.resolve(),
      log: () => Promise.resolve(),
      elicitInput: unsupported,
      requestSampling: unsupported,
    },
  } as unknown as ServerContext;
};

export const createChatTools = ({ tools, api, onError }: ChatToolsOptions): ChatTools => {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));

  /**
   * Runs a tool as the MCP server does: a throw is an error answer, and an answer that doesn't fit
   * its declared output or has TMDB data is held back.
   */
  const runGuarded = async (tool: Tool, input: unknown, mcp: ServerContext): Promise<ToolReply> => {
    let reply: ToolReply;
    try {
      reply = await tool.run(input as never, { api, mcp });
    } catch (error) {
      if (mcp.mcpReq.signal.aborted) throw mcp.mcpReq.signal.reason;
      const failure = error instanceof Error ? error : new Error(String(error));
      onError?.(failure, tool.name);
      return errorReply(`${tool.name} failed: ${failure.message}`);
    }
    // A tool with a declared output (such as find_title's handles) must answer with exactly it.
    const misfit = tool.output === undefined ? undefined : checkOutput(tool.output, reply);
    if (misfit !== undefined) {
      onError?.(
        new Error(`The answer did not fit its output: ${misfit}, so it was not sent`),
        tool.name,
      );
      return errorReply(`${tool.name} could not answer. The server log says why.`);
    }
    const leak = findTmdbData(reply);
    if (leak === undefined) return reply;
    onError?.(new Error(`The answer had TMDB data at ${leak}, so it was not sent`), tool.name);
    return errorReply(`${tool.name} could not answer. The server log says why.`);
  };

  return {
    specs: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inputSchemaOf(tool),
    })),

    run: async (call, signal, ask) => {
      const tool = byName.get(call.name);
      if (!tool) return { content: `There is no tool named ${call.name}.`, isError: true };
      if (call.invalidInput !== undefined) return { content: call.invalidInput, isError: true };
      const parsed = tool.input
        ? tool.input.safeParse(call.input)
        : ({ success: true, data: {} } as const);
      if (!parsed.success) {
        return {
          content: `The input is not valid: ${z.prettifyError(parsed.error)}`,
          isError: true,
        };
      }
      let inputResponses: Record<string, unknown> | undefined;
      let requestState: string | undefined;
      for (let asks = 0; asks <= maxAsks; asks += 1) {
        const reply = await runGuarded(
          tool,
          parsed.data,
          contextFor(signal, inputResponses, requestState),
        );
        if (!isInputRequired(reply)) return textOf(reply);
        if (asks === maxAsks) break;
        const answers: Record<string, unknown> = {};
        for (const [key, request] of Object.entries(reply.inputRequests ?? {})) {
          const question = yesNoQuestion(request);
          if (!question) {
            return {
              content: `${tool.name} asked for something the chat can't ask, so nothing changed.`,
              isError: true,
            };
          }
          const yes = await ask({ tool: tool.name, callId: call.id, message: question.message });
          signal.throwIfAborted();
          if (!yes) return { content: declined, isError: false };
          answers[key] = { action: 'accept', content: { [question.field]: true } };
        }
        inputResponses = { ...inputResponses, ...answers };
        requestState = reply.requestState;
      }
      return { content: `${tool.name} kept asking, so it was stopped.`, isError: true };
    },
  };
};
