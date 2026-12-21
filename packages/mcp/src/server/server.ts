import type { Client } from '@arrhub/contracts/client';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import type { McpHttpHandler } from '@modelcontextprotocol/server';
import { checkOutput } from '../registry/output.js';
import { findTmdbData } from '../registry/tmdb-guard.js';
import { errorReply } from '../registry/tool.js';
import type { Tool, ToolContext, ToolReply } from '../registry/tool.js';

/** The protocol revision the server is built against. Clients of the 2025 one still work. */
export const mcpProtocolVersion = '2026-07-28';

export interface McpHostOptions {
  tools: readonly Tool[];
  /** The V2 API the tools call. */
  api: Client;
  /** The server's version, in what it tells clients. */
  version: string;
  /** Hears about tool failures and blocked answers. Never gets the answer itself. */
  onError?: (error: Error, tool?: string) => void;
}

const instructions =
  'ArrHub finds, downloads and organises films, series and anime. Use the tools to look at ' +
  'the library and downloads. Tools that change something ask the user to confirm first.';

const runTool = async (
  tool: Tool,
  input: unknown,
  context: ToolContext,
  onError: McpHostOptions['onError'],
): Promise<ToolReply> => {
  let reply: ToolReply;
  try {
    reply = await tool.run(input as never, context);
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    onError?.(failure, tool.name);
    return errorReply(`${tool.name} failed: ${failure.message}`);
  }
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

/** One MCP server with every tool. The HTTP handler makes one for each request. */
export const createMcpServer = ({ tools, api, version, onError }: McpHostOptions): McpServer => {
  const server = new McpServer(
    { name: 'arrhub', title: 'ArrHub', version },
    { capabilities: { tools: {} }, instructions },
  );
  for (const tool of tools) {
    const config = {
      ...(tool.title !== undefined && { title: tool.title }),
      description: tool.description,
      ...(tool.annotations && { annotations: tool.annotations }),
    };
    if (tool.input) {
      server.registerTool(tool.name, { ...config, inputSchema: tool.input }, (input, mcp) =>
        runTool(tool, input, { api, mcp }, onError),
      );
    } else {
      server.registerTool(tool.name, config, (mcp) => runTool(tool, {}, { api, mcp }, onError));
    }
  }
  return server;
};

/**
 * Serves MCP over Streamable HTTP, stateless: each request gets a fresh server and nothing is
 * kept between requests. It speaks 2026-07-28, and 2025 clients get the stateless fallback.
 * It checks no token: the caller does that before handing the request on.
 */
export const createMcpHttpHandler = (options: McpHostOptions): McpHttpHandler =>
  createMcpHandler(() => createMcpServer(options), {
    legacy: 'stateless',
    ...(options.onError && { onerror: (error: Error) => options.onError?.(error) }),
    // No console output: failures reach onError, and the server log.
    logger: {},
  });
