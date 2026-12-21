// Helpers for the write tools' tests. Not used by the server.
import type { Client as ApiClient } from '@arrhub/contracts/client';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { ElicitResult } from '@modelcontextprotocol/client';
import type { ServerContext } from '@modelcontextprotocol/server';
import { createMcpHttpHandler, mcpProtocolVersion } from '../server/server.js';
import type { Tool } from '../registry/tool.js';

/** The person's answer to a confirmation, as a client sends it back on the second call. */
export type Answer = ElicitResult;

export const yes: Answer = { action: 'accept', content: { confirm: true } };

/** The MCP request a tool sees: the first call has no answer, the second has `answer`. */
export const mcpWith = (answer?: Answer): ServerContext =>
  ({
    mcpReq: {
      signal: new AbortController().signal,
      ...(answer && { inputResponses: { confirm: answer } }),
    },
  }) as unknown as ServerContext;

/** The message of the confirmation a reply asks for, or undefined when it asks for none. */
export const askedMessage = (reply: unknown): string | undefined => {
  const requests = (reply as { inputRequests?: Record<string, { params?: { message?: string } }> })
    .inputRequests;
  return requests?.['confirm']?.params?.message;
};

/**
 * A real MCP client on the tools through the HTTP handler, in process. A `modern` client speaks
 * 2026-07-28, a `legacy` one 2025. Without `answer` the client can't be asked anything.
 */
export const connect = async (
  tools: readonly Tool[],
  api: ApiClient,
  mode: 'modern' | 'legacy',
  answer?: (message: string) => Answer,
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
