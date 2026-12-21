import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';
import type { Transport } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import type { StdioServerHandle } from '@modelcontextprotocol/server/stdio';
import { mcpProtocolVersion } from '../server/server.js';

export interface BridgeOptions {
  /** The HTTP endpoint, such as `http://192.168.1.10:4848/mcp`. */
  url: string;
  token: string;
  /** For tests. Defaults to this process's stdin and stdout. */
  transport?: Transport;
  /** For tests. */
  fetch?: typeof fetch;
}

export interface Bridge {
  close: () => Promise<void>;
}

const version = '0.0.0';

/**
 * Serves MCP on stdio and forwards each tool call to the HTTP endpoint. A request for input,
 * such as a confirmation, goes back to the stdio client as it came, and its answer forward
 * with the retried call, so the bridge keeps no state of its own.
 */
export const startBridge = async ({
  url,
  token,
  transport,
  fetch,
}: BridgeOptions): Promise<Bridge> => {
  const remote = new Client(
    { name: 'arrhub-mcp', version },
    {
      versionNegotiation: { mode: { pin: mcpProtocolVersion } },
      // Whether the person can be asked is the stdio client's to say. The bridge passes it on.
      capabilities: { elicitation: { form: {} } },
      inputRequired: { autoFulfill: false },
      logger: {},
    },
  );
  await remote.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      authProvider: { token: () => Promise.resolve(token) },
      ...(fetch && { fetch }),
    }),
  );
  const info = remote.getServerVersion();
  const instructions = remote.getInstructions();

  const createServer = () => {
    const mcp = new McpServer(
      { name: info?.name ?? 'arrhub', version: info?.version ?? version },
      {
        capabilities: { tools: {} },
        ...(instructions !== undefined && { instructions }),
      },
    );
    // The low-level handlers, as the tools are the remote server's, not this one's.
    const { server } = mcp;
    server.setRequestHandler('tools/list', (request, ctx) =>
      remote.listTools(request.params, { signal: ctx.mcpReq.signal }),
    );
    server.setRequestHandler('tools/call', (request, ctx) => {
      const { inputResponses } = ctx.mcpReq;
      const requestState = ctx.mcpReq.requestState<string>();
      return remote.callTool(
        {
          ...request.params,
          ...(inputResponses && { inputResponses }),
          ...(requestState !== undefined && { requestState }),
        },
        { signal: ctx.mcpReq.signal, allowInputRequired: true },
      );
    });
    return mcp;
  };

  const stdio: StdioServerHandle = serveStdio(createServer, transport ? { transport } : {});
  return {
    close: async () => {
      await stdio.close();
      await remote.close();
    },
  };
};
