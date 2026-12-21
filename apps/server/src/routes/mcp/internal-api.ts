import { createClient } from '@arrhub/contracts/client';
import type { Client } from '@arrhub/contracts/client';
import type { FastifyInstance } from 'fastify';

// No request leaves the process: the address only gives the client a URL to build.
const base = 'http://arrhub.internal';

// Statuses whose response can't have a body.
const empty = new Set([204, 205, 304]);

/**
 * The V2 API as the typed client, answered in process by the server itself, with the rights of
 * the given token. MCP tools are a thin layer over it.
 */
export const createInternalApi = (app: FastifyInstance, token: string): Client =>
  createClient({
    baseUrl: base,
    token,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const body = request.body ? await request.text() : undefined;
      const answer = await app.inject({
        method: request.method,
        url: url.pathname + url.search,
        headers: Object.fromEntries(request.headers),
        ...(body !== undefined && { payload: body }),
      });
      const headers = new Headers();
      for (const [name, value] of Object.entries(answer.headers)) {
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item !== undefined) headers.append(name, String(item));
        }
      }
      const status = answer.statusCode;
      return new Response(empty.has(status) ? null : answer.rawPayload, { status, headers });
    },
  });
