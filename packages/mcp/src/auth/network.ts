import { BlockList, isIP } from 'node:net';

/** Loopback, the private LAN ranges and Tailscale, for IPv4 and IPv6. */
export const defaultHomeNetworks: readonly string[] = [
  '127.0.0.0/8',
  '::1/128',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '100.64.0.0/10',
  'fd7a:115c:a1e0::/48',
];

/** Splits `10.0.0.0/8` into its address and prefix, or undefined when it isn't one. */
export const parseNetwork = (
  network: string,
): { address: string; prefix: number; family: 'ipv4' | 'ipv6' } | undefined => {
  const [address = '', bits, extra] = network.trim().split('/');
  const version = isIP(address);
  if (version === 0 || bits === undefined || extra !== undefined || !/^\d{1,3}$/.test(bits)) {
    return undefined;
  }
  const prefix = Number(bits);
  if (prefix > (version === 4 ? 32 : 128)) return undefined;
  return { address, prefix, family: version === 4 ? 'ipv4' : 'ipv6' };
};

/** An address as it may arrive: `::ffff:10.0.0.1`, `[::1]:80`, `10.0.0.1:80` or `fe80::1%eth0`. */
const plainAddress = (value: string): string => {
  let address = value.trim().replace(/^"|"$/g, '');
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address);
  if (bracketed?.[1] !== undefined) address = bracketed[1];
  else if (/^[\d.]+:\d+$/.test(address)) address = address.replace(/:\d+$/, '');
  return address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
};

/** Decides whether addresses are all inside the given networks. Throws on a network it can't read. */
export const createNetworkCheck = (
  networks: readonly string[],
): ((addresses: readonly string[]) => boolean) => {
  const list = new BlockList();
  for (const network of networks) {
    const parsed = parseNetwork(network);
    if (!parsed) throw new Error(`${network} is not a network such as 192.168.0.0/16`);
    list.addSubnet(parsed.address, parsed.prefix, parsed.family);
  }
  const inside = (value: string) => {
    const address = plainAddress(value);
    const version = isIP(address);
    return version !== 0 && list.check(address, version === 4 ? 'ipv4' : 'ipv6');
  };
  return (addresses) => addresses.length > 0 && addresses.every(inside);
};

type Headers = Record<string, string | string[] | undefined>;

const all = (value: string | string[] | undefined): string[] =>
  (Array.isArray(value) ? value : value === undefined ? [] : [value]).flatMap((item) =>
    item.split(','),
  );

/**
 * Every address a request passed through: the peer, and any a proxy in front names. A proxy on
 * this computer, such as `tailscale serve`, connects from loopback, so the address it forwards
 * decides. A forged header can only add addresses, and so only refuse more. Undefined means
 * the request came from the internet for sure: through Tailscale Funnel, or with a header that
 * can't be read.
 */
export const requestAddresses = (peer: string, headers: Headers): string[] | undefined => {
  if (headers['tailscale-funnel-request'] !== undefined) return undefined;
  const forwarded: string[] = all(headers['x-forwarded-for']).map(plainAddress);
  for (const element of all(headers.forwarded)) {
    for (const pair of element.split(';')) {
      const [name = '', value = ''] = pair.split('=');
      if (name.trim().toLowerCase() === 'for') forwarded.push(plainAddress(value));
    }
  }
  if (forwarded.some((address) => isIP(address) === 0)) return undefined;
  return [peer, ...forwarded];
};
