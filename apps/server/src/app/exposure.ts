import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { NetworkInterfaceInfo } from 'node:os';
import type { FastifyBaseLogger } from 'fastify';

const home = new BlockList();
// Loopback, private LANs, link-local and Tailscale.
for (const [network, prefix] of [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['169.254.0.0', 16],
  ['100.64.0.0', 10],
] as const) {
  home.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fd7a:115c:a1e0::', 48],
] as const) {
  home.addSubnet(network, prefix, 'ipv6');
}

/** True for an address only this computer, the home network or Tailscale can reach. */
export const isHomeAddress = (address: string): boolean => {
  // An IPv4 address can come as ::ffff:10.0.0.1, and a link-local one with its zone, as fe80::1%eth0.
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  const family = isIP(plain);
  return family !== 0 && home.check(plain, family === 4 ? 'ipv4' : 'ipv6');
};

/**
 * The addresses the server listens on that the internet may reach. Listening on 0.0.0.0 or :: is
 * listening on every interface of its family, so it is those interfaces' addresses.
 */
export const publicAddresses = (
  listening: readonly string[],
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
): string[] => {
  const all = Object.values(interfaces).flatMap((list) => list ?? []);
  const addresses = listening.flatMap((address) => {
    if (address === '0.0.0.0') return all.filter((i) => i.family === 'IPv4').map((i) => i.address);
    // On most systems :: takes IPv4 connections too.
    if (address === '::') return all.map((i) => i.address);
    return [address];
  });
  return [...new Set(addresses)].filter((address) => !isHomeAddress(address));
};

/** Says at start who can use the server, and warns when the internet may reach it without a token. */
export const logAccess = (
  log: FastifyBaseLogger,
  adminToken: string | undefined,
  listening: readonly string[],
  interfaces = networkInterfaces(),
): void => {
  if (adminToken !== undefined) return;
  const exposed = publicAddresses(listening, interfaces);
  if (exposed.length === 0) {
    log.info('there is no admin token, so whoever can reach the server can use it');
    return;
  }
  log.warn(
    { addresses: exposed },
    'there is no admin token, and the server listens on a public address. Keep it off the internet, or set ARRHUB_ADMIN_TOKEN',
  );
};
