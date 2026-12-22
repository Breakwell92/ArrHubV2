import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';

// By the request itself, not a header or address, so nothing a visitor sends can change it.
const fromEntrance = new WeakSet<IncomingMessage>();

/** Whether a request came in through the family entrance, and so may come from the internet. */
export const isFromFamilyEntrance = (request: FastifyRequest): boolean =>
  fromEntrance.has(request.raw);

/** On every answer from the family entrance. The app loads nothing from anywhere else. */
export const entranceHeaders = {
  'content-security-policy': [
    "default-src 'self'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow',
} as const;

/**
 * Opens the family entrance: a second port onto the same app, whose requests are marked so that
 * `Authenticator.check` only lets a signed-in person in, to what their role may do. Call it before the
 * app listens. It closes with the app.
 */
export const openFamilyEntrance = async (
  app: FastifyInstance,
  { host, port }: { host: string; port: number },
): Promise<AddressInfo> => {
  const server = createServer((request, response) => {
    fromEntrance.add(request);
    app.routing(request, response);
  });
  // A film and its seeks take a few connections each. This is far more than a family needs.
  server.maxConnections = 500;
  server.headersTimeout = 15_000;
  server.requestTimeout = 60_000;
  app.addHook('preClose', (done) => {
    server.close();
    done();
  });
  app.addHook('onClose', (_, done) => {
    server.closeAllConnections();
    done();
  });
  await app.ready();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host, port }, resolve);
  });
  return server.address() as AddressInfo;
};
