import { isIP } from 'node:net';
import type { FastifyRequest } from 'fastify';

const plain = (address: string) => address.trim().replace(/^::ffff:(?=\d+\.)/i, '');
const isLoopback = (address: string) => address === '::1' || address.startsWith('127.');

/**
 * Where a request came from. Only a proxy on this computer, such as Caddy or `tailscale serve`, is
 * believed about it, and only the last address it names, as a visitor can write the ones before.
 */
export const clientAddress = (request: FastifyRequest): string => {
  const peer = plain(request.socket.remoteAddress ?? '');
  if (!isLoopback(peer)) return peer;
  const header = request.headers['x-forwarded-for'];
  const last = plain(
    (Array.isArray(header) ? header.join(',') : (header ?? '')).split(',').at(-1) ?? '',
  );
  return isIP(last) === 0 ? peer : last;
};

/** The address to count attempts by. One home has a whole /64 of IPv6 addresses, so it is one key. */
export const addressKey = (address: string): string => {
  if (isIP(address) !== 6) return address;
  const [head = '', tail] = address.replace(/%.*$/, '').split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array.from({ length: zeros }, () => '0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
};
