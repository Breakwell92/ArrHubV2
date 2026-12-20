import type { NetworkInterfaceInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { isHomeAddress, logAccess, publicAddresses } from './exposure.js';
import { createLogger } from './log.js';

const card = (address: string): NetworkInterfaceInfo =>
  ({ address, family: address.includes(':') ? 'IPv6' : 'IPv4' }) as NetworkInterfaceInfo;
type Interfaces = NodeJS.Dict<NetworkInterfaceInfo[]>;
const atHome: Interfaces = {
  lo: [card('127.0.0.1'), card('::1')],
  eth0: [card('192.168.1.20')],
};
const online: Interfaces = { ...atHome, eth1: [card('203.0.113.7'), card('2001:db8::7')] };

describe('a home address', () => {
  it.each([
    '127.0.0.1',
    '::1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.20',
    '169.254.1.1',
    '100.64.0.1',
    '100.127.255.255',
    'fd12::1',
    'fe80::1%eth0',
    'fd7a:115c:a1e0::1',
    '::ffff:192.168.1.20',
  ])('includes %s', (address) => {
    expect(isHomeAddress(address)).toBe(true);
  });

  it.each(['203.0.113.7', '172.32.0.1', '100.128.0.1', '2001:db8::7', '::ffff:8.8.8.8', 'x'])(
    'leaves out %s',
    (address) => {
      expect(isHomeAddress(address)).toBe(false);
    },
  );
});

describe('the public addresses', () => {
  it('are the interfaces of every address', () => {
    expect(publicAddresses(['0.0.0.0'], online)).toEqual(['203.0.113.7']);
    expect(publicAddresses(['::'], online)).toEqual(['203.0.113.7', '2001:db8::7']);
    expect(publicAddresses(['0.0.0.0', '::'], atHome)).toEqual([]);
  });

  it('are one address when it is listening on one', () => {
    expect(publicAddresses(['192.168.1.20'], online)).toEqual([]);
    expect(publicAddresses(['203.0.113.7'], atHome)).toEqual(['203.0.113.7']);
  });
});

describe('the access line at start', () => {
  const logged = (adminToken: string | undefined, listening: string[], interfaces = online) => {
    const lines: string[] = [];
    const log = createLogger({ write: (line) => lines.push(line) }, 'info', []);
    logAccess(log, adminToken, listening, interfaces);
    return lines.map((line) => JSON.parse(line) as { level: number; msg: string });
  };

  it('warns when an open server may be on the internet', () => {
    const [line] = logged(undefined, ['0.0.0.0']);
    expect(line).toMatchObject({ level: 40, addresses: ['203.0.113.7'] });
    expect(line?.msg).toContain('ARRHUB_ADMIN_TOKEN');
  });

  it('only notes an open server at home', () => {
    expect(logged(undefined, ['0.0.0.0'], atHome)).toMatchObject([{ level: 30 }]);
    expect(logged(undefined, ['127.0.0.1'])).toMatchObject([{ level: 30 }]);
  });

  it('says nothing when there is a token', () => {
    expect(logged('sixteen-letters-x', ['0.0.0.0'])).toEqual([]);
  });
});
