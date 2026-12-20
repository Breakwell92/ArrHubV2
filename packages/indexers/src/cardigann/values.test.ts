import { describe, expect, it } from 'vitest';
import { readCount, readNumber, readSize } from './values.js';

describe('readSize', () => {
  it('reads sizes in binary units, as Cardigann does', () => {
    expect(readSize('1.4 GiB')).toBe(1503238554);
    expect(readSize('1.46\u00a0GB')).toBe(1567663063);
    expect(readSize('700.5 MB')).toBe(734527488);
    expect(readSize('1,5 ГБ')).toBe(1610612736);
    expect(readSize('12 KB')).toBe(12288);
    expect(readSize('1468006400')).toBe(1468006400);
    expect(readSize('100 B')).toBe(100);
  });

  it('returns nothing without a number', () => {
    expect(readSize('unknown')).toBeUndefined();
  });
});

describe('readNumber', () => {
  it('tells decimal points from thousands separators', () => {
    expect(readNumber('1,234')).toBe(1234);
    expect(readNumber('1,234.5')).toBe(1234.5);
    expect(readNumber('1.234,5')).toBe(1234.5);
    expect(readNumber('2,5')).toBe(2.5);
    expect(readNumber('1.234.567')).toBe(1234567);
    expect(readNumber(' 12 ')).toBe(12);
  });

  it('reads counts', () => {
    expect(readCount('\u00a01 234')).toBe(1234);
    expect(readCount('-')).toBeUndefined();
  });
});
