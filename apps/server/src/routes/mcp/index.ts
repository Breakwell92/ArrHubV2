import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { aiRoutes } from '@arrhub/contracts';
import {
  bearerToken,
  createMcpHttpHandler,
  createMcpToken,
  createNetworkCheck,
  defaultHomeNetworks,
  hashMcpToken,
  loadTools,
  mcpTokenMatches,
  requestAddresses,
} from '@arrhub/mcp';
import type { Tool } from '@arrhub/mcp';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { defineFeature } from '../../app/feature.js';
import type { Feature } from '../../app/feature.js';
import { fail } from '../../app/problem.js';
import { createInternalApi } from './internal-api.js';
import { readStored, saveStored, toConfig } from './settings.js';

/** Where MCP clients connect. Outside `/api`, as it speaks MCP rather than the REST API. */
export const mcpPath = '/mcp';

// The same from src/routes/mcp and dist/routes/mcp.
const readVersion = () =>
  z
    .object({ version: z.string().min(1) })
    .parse(JSON.parse(readFileSync(join(import.meta.dirname, '../../../package.json'), 'utf8')))
    .version;

// Headers about the connection, which the web request must not copy.
const hopByHop = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'content-length',
]);

const toWebRequest = (request: FastifyRequest, signal: AbortSignal): Request => {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || hopByHop.has(name)) continue;
    headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  const hasBody = request.body !== undefined && request.method === 'POST';
  return new Request(`http://${request.host}${request.url}`, {
    method: request.method,
    headers,
    signal,
    ...(hasBody && { body: JSON.stringify(request.body) }),
  });
};

/** True when a page in a browser sent it from somewhere else, as DNS rebinding would. */
const fromOtherSite = (request: FastifyRequest): boolean => {
  const origin = request.headers.origin;
  if (origin === undefined) return false;
  const host = `http://${request.host}`;
  return (
    !URL.canParse(origin) || !URL.canParse(host) || new URL(origin).host !== new URL(host).host
  );
};

export interface McpFeatureOptions {
  /** Left out, the tools in the MCP package's tools folder. */
  tools?: readonly Tool[];
  version?: string;
}

/**
 * The MCP endpoint and its settings. It is a thin layer over the API: each tool calls the
 * REST API in process. It has its own token, never a device's, and by default only answers the
 * home network and Tailscale.
 */
export const createMcpFeature = ({ tools, version }: McpFeatureOptions = {}): Feature =>
  defineFeature(async ({ route, app, auth, database, config, log }) => {
    const inHome = createNetworkCheck(config.mcpHomeNetworks ?? defaultHomeNetworks);
    const api = createInternalApi(app, auth.createInternalToken());
    const handler = createMcpHttpHandler({
      tools: tools ?? (await loadTools()),
      api,
      version: version ?? readVersion(),
      onError: (error, tool) => {
        log.warn({ err: error, tool }, 'MCP request failed');
      },
    });
    app.addHook('onClose', () => handler.close());

    route(aiRoutes.getMcp).handle(() => toConfig(readStored(database)));

    route(aiRoutes.updateMcp).handle(({ body }) => {
      const stored = readStored(database);
      const next = {
        ...stored,
        homeNetworkOnly: body.homeNetworkOnly ?? stored.homeNetworkOnly,
        ...(body.dailyGrabCap !== undefined && { dailyGrabCap: body.dailyGrabCap }),
      };
      saveStored(database, next);
      return toConfig(next);
    });

    route(aiRoutes.rotateMcpToken).handle(() => {
      const token = createMcpToken();
      saveStored(database, { ...readStored(database), tokenHash: hashMcpToken(token) });
      log.info('the MCP token was replaced');
      return { token };
    });

    app.route({
      method: ['GET', 'POST', 'DELETE'],
      url: mcpPath,
      // It checks its own token below, not a device's. A token is no person, so never from outside.
      config: { auth: 'none', access: 'home' },
      handler: async (request, reply) => {
        if (fromOtherSite(request)) return fail(403, 'MCP is not open to web pages');
        const stored = readStored(database);
        if (stored.homeNetworkOnly) {
          const addresses = requestAddresses(request.ip, request.headers);
          if (!addresses || !inHome(addresses)) {
            return fail(403, 'MCP only answers the home network. Settings can change that');
          }
        }
        if (stored.tokenHash === undefined) {
          return fail(401, 'MCP is off until a token is made for it in Settings');
        }
        const token = bearerToken(request.headers.authorization);
        if (token === undefined || !mcpTokenMatches(token, stored.tokenHash)) {
          return fail(401, 'Send the MCP token');
        }
        const abort = new AbortController();
        reply.raw.on('close', () => {
          if (!reply.raw.writableFinished) abort.abort();
        });
        const response = await handler.fetch(toWebRequest(request, abort.signal), {
          parsedBody: request.body,
        });
        // Fastify sends a web Response as it is, an event stream included.
        return reply.send(response);
      },
    });
  });

export default createMcpFeature();
