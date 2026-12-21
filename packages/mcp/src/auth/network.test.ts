import { describe, expect, it } from 'vitest';
import {
  createNetworkCheck,
  defaultHomeNetworks,
  parseNetwork,
  requestAddresses,
} from './network.js';

describe('createNetworkCheck', () => {
  const home = createNetworkCheck(defaultHomeNetworks);

  it.each([
    '127.0.0.1',
    '::1',
    '::ffff:192.168.1.20',
    '10.1.2.3',
    '172.31.255.1',
    '100.100.1.1',
    'fd7a:115c:a1e0::5',
    '[::1]:4848',
    '192.168.1.20:51000',
  ])('lets %s in', (address) => {
    expect(home([address])).toBe(true);
  });

  it.each(['8.8.8.8', '172.32.0.1', '100.128.0.1', '2001:db8::1', 'fe80::1', 'unknown', ''])(
    'keeps %s out',
    (address) => {
      expect(home([address])).toBe(false);
    },
  );

  it('needs every address inside, and at least one', () => {
    expect(home(['127.0.0.1', '100.101.102.103'])).toBe(true);
    expect(home(['127.0.0.1', '8.8.8.8'])).toBe(false);
    expect(home([])).toBe(false);
  });

  it('uses the networks it is given', () => {
    const only = createNetworkCheck(['192.168.50.0/24']);
    expect(only(['192.168.50.9'])).toBe(true);
    expect(only(['192.168.51.9'])).toBe(false);
    expect(only(['127.0.0.1'])).toBe(false);
  });

  it('refuses a network it cannot read', () => {
    expect(() => createNetworkCheck(['192.168.0.0'])).toThrow(/192\.168\.0\.0 is not a network/);
  });
});

describe('parseNetwork', () => {
  it('reads IPv4 and IPv6 networks', () => {
    expect(parseNetwork('10.0.0.0/8')).toEqual({ address: '10.0.0.0', prefix: 8, family: 'ipv4' });
    expect(parseNetwork(' fc00::/7 ')).toEqual({ address: 'fc00::', prefix: 7, family: 'ipv6' });
  });

  it.each(['10.0.0.0/33', '::/129', '10.0.0/8', 'home/8', '10.0.0.0/8/1', '10.0.0.0/x'])(
    'refuses %s',
    (network) => {
      expect(parseNetwork(network)).toBeUndefined();
    },
  );
});

describe('requestAddresses', () => {
  it('is the peer when there is no proxy', () => {
    expect(requestAddresses('192.168.1.5', {})).toEqual(['192.168.1.5']);
  });

  it('adds what a proxy forwards, so tailscale serve from loopback is judged by its client', () => {
    expect(requestAddresses('127.0.0.1', { 'x-forwarded-for': '100.64.0.7' })).toEqual([
      '127.0.0.1',
      '100.64.0.7',
    ]);
    expect(
      requestAddresses('127.0.0.1', {
        'x-forwarded-for': ['8.8.8.8, 10.0.0.1'],
        forwarded: 'for="[2001:db8::1]:4711";proto=https, for=192.0.2.60',
      }),
    ).toEqual(['127.0.0.1', '8.8.8.8', '10.0.0.1', '2001:db8::1', '192.0.2.60']);
  });

  it('is undefined through Tailscale Funnel or for a forwarded address it cannot read', () => {
    expect(requestAddresses('127.0.0.1', { 'tailscale-funnel-request': '?1' })).toBeUndefined();
    expect(requestAddresses('127.0.0.1', { forwarded: 'for=_hidden' })).toBeUndefined();
    expect(requestAddresses('127.0.0.1', { 'x-forwarded-for': 'unknown' })).toBeUndefined();
  });
});
