import { describe, expect, it } from 'vitest';
import { bencode } from './bencode.js';

describe('bencode', () => {
  it('writes numbers, strings, lists and bytes', () => {
    expect(bencode(42).toString()).toBe('i42e');
    expect(bencode(-3).toString()).toBe('i-3e');
    expect(bencode('spam').toString()).toBe('4:spam');
    expect(bencode('é').toString('latin1')).toBe('2:\xc3\xa9');
    expect(bencode(['a', 1, []]).toString()).toBe('l1:ai1elee');
    expect(bencode(Uint8Array.of(0, 255))).toEqual(Buffer.from([0x32, 0x3a, 0, 255]));
  });

  it('sorts dictionary keys by their bytes', () => {
    expect(bencode({ b: 1, a: 'x', B: 2 }).toString()).toBe('d1:Bi2e1:a1:x1:bi1ee');
  });

  it('refuses fractions', () => {
    expect(() => bencode(1.5)).toThrow(/whole numbers/);
  });
});
