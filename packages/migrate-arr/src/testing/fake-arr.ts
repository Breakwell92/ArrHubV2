import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ArrApp, ArrConnection } from '@arrhub/contracts';
import { prowlarr, radarr, sonarr } from './fixtures.js';

export interface SeenRequest {
  method: string;
  url: string;
}

export interface FakeArr {
  connection: ArrConnection;
  /** Every request it was sent, whatever its method. */
  requests: SeenRequest[];
  close: () => Promise<void>;
}

const fixtures: Record<ArrApp, Record<string, unknown>> = { radarr, sonarr, prowlarr };

/**
 * A fake Radarr, Sonarr or Prowlarr on loopback, answering from the fixtures. It wants the key in
 * X-Api-Key, and refuses anything but GET, after noting it.
 */
export const startFakeArr = async (
  app: ArrApp,
  { apiKey = `fake-${app}-key`, answers = fixtures[app] } = {},
): Promise<FakeArr> => {
  const requests: SeenRequest[] = [];
  const server = createServer((request: IncomingMessage, response) => {
    const url = request.url ?? '/';
    requests.push({ method: request.method ?? '', url });
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    const key = url.replace(/^\/+/, '');
    if (request.method !== 'GET') send(405, { message: 'Read only' });
    else if (request.headers['x-api-key'] !== apiKey) send(401, { message: 'Unauthorized' });
    else if (!(key in answers)) send(404, { message: 'NotFound' });
    else send(200, answers[key]);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    connection: { app, baseUrl: `http://127.0.0.1:${String(port)}`, apiKey },
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
};
