// The smallest HTTP tracker: every announce is answered with the same peers, the seeder.
import { isIPv4 } from 'node:net';
import { bencode } from './bencode.js';
import { listen } from './http.js';
import type { Running } from './http.js';

export interface Peer {
  ip: string;
  port: number;
}

/** Peers in the compact form: four bytes of IPv4 address, then two of port. */
export function compactPeers(peers: readonly Peer[]): Buffer {
  return Buffer.concat(
    peers.map(({ ip, port }) => {
      if (!isIPv4(ip)) throw new Error(`${ip} is not an IPv4 address`);
      const bytes = Buffer.alloc(6);
      ip.split('.').forEach((part, index) => bytes.writeUInt8(Number(part), index));
      bytes.writeUInt16BE(port, 4);
      return bytes;
    }),
  );
}

export function announceReply(peers: readonly Peer[]): Buffer {
  return bencode({
    complete: peers.length,
    incomplete: 0,
    interval: 10,
    'min interval': 5,
    peers: compactPeers(peers),
  });
}

/**
 * Starts the tracker. libtorrent only announces to a tracker on a private address when its path
 * is /announce, so that is the only path it answers.
 */
export async function startTracker(
  peers: readonly Peer[],
  { host, port }: { host: string; port: number },
): Promise<Running & { announces: () => number }> {
  let announces = 0;
  const running = await listen(
    (request, response) => {
      if (new URL(request.url ?? '/', 'http://tracker').pathname !== '/announce') {
        response.writeHead(404).end();
        return;
      }
      announces += 1;
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end(announceReply(peers));
    },
    { host, port },
  );
  return { ...running, announces: () => announces };
}
