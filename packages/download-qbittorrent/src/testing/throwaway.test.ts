import { expect, it } from 'vitest';
import { throwawayUrl } from './throwaway.js';

it('accepts only this computer', () => {
  for (const address of ['http://localhost:1', 'http://127.0.0.1:1', 'http://[::1]:1']) {
    expect(throwawayUrl(address)).toBe(`${address}/`);
  }
  for (const address of [
    '',
    'localhost:8080',
    'http://192.168.1.2:8080',
    'http://qbittorrent:8080',
    'http://localhost.example.com',
    'http://localhost@example.com',
    'https://localhost',
  ]) {
    expect(() => throwawayUrl(address)).toThrow('throwaway');
  }
});
