import { expect, it } from 'vitest';
import { addressOrigins, allowedOrigin } from './origins.js';

const addresses = {
  lan: 'http://192.168.1.10:4848/',
  tailscale: 'https://media.example.ts.net',
};

it('lists the origins of the saved addresses', () => {
  expect(addressOrigins(addresses)).toEqual([
    'http://192.168.1.10:4848',
    'https://media.example.ts.net',
  ]);
  expect(addressOrigins({})).toEqual([]);
});

it('allows only the addresses of the server itself', () => {
  expect(allowedOrigin('http://192.168.1.10:4848', addresses)).toBe('http://192.168.1.10:4848');
  expect(allowedOrigin('https://media.example.ts.net', addresses)).toBe(
    'https://media.example.ts.net',
  );
  expect(allowedOrigin('http://192.168.1.10:4849', addresses)).toBeUndefined();
  expect(allowedOrigin('https://evil.example', addresses)).toBeUndefined();
  expect(allowedOrigin(undefined, addresses)).toBeUndefined();
  expect(allowedOrigin('http://192.168.1.10:4848', {})).toBeUndefined();
});
