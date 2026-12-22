import type { FastifyRequest } from 'fastify';
import { expect, it } from 'vitest';
import { addressKey, clientAddress } from './client-address.js';

const from = (remoteAddress: string, forwarded?: string) =>
  clientAddress({
    socket: { remoteAddress },
    headers: { 'x-forwarded-for': forwarded },
  } as unknown as FastifyRequest);

it('believes only a proxy on this computer, and only the last address', () => {
  expect(from('::ffff:127.0.0.1', '1.1.1.1, 203.0.113.7')).toBe('203.0.113.7');
  expect(from('192.168.1.5', '203.0.113.7')).toBe('192.168.1.5');
  expect(from('127.0.0.1', 'nonsense')).toBe('127.0.0.1');
  expect(from('127.0.0.1')).toBe('127.0.0.1');
});

it('counts a whole IPv6 network as one', () => {
  expect(addressKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
  expect(addressKey('2001:DB8:0001:2::9')).toBe('2001:db8:1:2::/64');
  expect(addressKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
  expect(addressKey('203.0.113.7')).toBe('203.0.113.7');
});
