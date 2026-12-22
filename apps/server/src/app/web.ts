import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sendProblem } from './problem.js';

/** The web UI does its own routing, so a page it knows isn't a file here. */
const wantsPage = ({ method, url, headers }: FastifyRequest) => {
  // Decoded, as the router does, so /%61pi is no way around the check.
  const path = decodeURIComponent(url.split('?', 1)[0] ?? '');
  return (
    ['GET', 'HEAD'].includes(method) &&
    !/^\/api(\/|$)/i.test(path) &&
    // A missing script must stay a 404: the page in its place would only be a strange syntax error.
    (extname(path) === '' || (headers.accept ?? '').includes('text/html'))
  );
};

/** Serves the built web UI, and answers every request that no route matches. */
export const serveWeb = async (app: FastifyInstance, webDir: string): Promise<void> => {
  // There may be no build yet. Once there is one it is served, without a restart.
  const index = join(webDir, 'index.html');
  await app.register(fastifyStatic, {
    serve: false,
    root: webDir,
    suppressWarning: true,
    cacheControl: false,
  });

  // These handlers return nothing: Fastify adds listeners for each reply returned, and a page passes
  // through enough of them for Node to warn about a leak.
  app.setNotFoundHandler((request, reply) => {
    if (!wantsPage(request) || !existsSync(index)) {
      reply.removeHeader('cache-control');
      sendProblem(reply, { type: 'about:blank', title: 'Not found', status: 404 });
      return;
    }
    // Always checked again, so a new version shows up on the next visit.
    reply.header('cache-control', 'no-cache').sendFile('index.html');
  });

  app.route<{ Params: { '*': string } }>({
    method: ['GET', 'HEAD'],
    url: '/*',
    // The page has to load before a device can pair.
    config: { auth: 'none', access: 'anyone' },
    handler: (request, reply) => {
      const path = request.params['*'];
      if (path === '' || /^api(\/|$)/i.test(path) || !existsSync(index)) {
        reply.callNotFound();
        return;
      }
      // Vite names these after their contents, so they never change.
      const isHashed = path.startsWith('assets/');
      reply
        .header('cache-control', isHashed ? 'public, max-age=31536000, immutable' : 'no-cache')
        .sendFile(path);
    },
  });
};
