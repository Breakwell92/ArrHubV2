import { describe, expect, it } from 'vitest';
import { DefinitionError } from './errors.js';
import { parseDate, readDate } from './dates.js';

describe('parseDate', () => {
  it('reads .NET formats with zones', () => {
    expect(parseDate('27 Oct 17 00:00:00 +03:00', 'dd MMM yy HH:mm:ss zzz')).toBe(
      '2017-10-26T21:00:00.000Z',
    );
    expect(parseDate('2023-11-14 22:13 -00:00', 'yyyy-MM-dd HH:mm zzz')).toBe(
      '2023-11-14T22:13:00.000Z',
    );
    expect(parseDate('Sat, 03 Jan 2026 01:27:58 +00:00', 'ddd, dd MMM yyyy HH:mm:ss zzz')).toBe(
      '2026-01-03T01:27:58.000Z',
    );
    expect(parseDate('5/1/1999 1:02 PM', 'M/d/yyyy h:mm tt')).toBe('1999-05-01T13:02:00.000Z');
  });

  it('puts two-digit years from 50 in the 1900s', () => {
    expect(parseDate('01.02.51', 'dd.MM.yy')).toBe('1951-02-01T00:00:00.000Z');
  });

  it('returns nothing for text that does not fit or a date that does not exist', () => {
    expect(parseDate('yesterday', 'yyyy-MM-dd')).toBeUndefined();
    expect(parseDate('2023-02-31', 'yyyy-MM-dd')).toBeUndefined();
  });

  it('refuses formats it cannot read', () => {
    expect(() => parseDate('', 'yyyy g')).toThrow(DefinitionError);
  });
});

describe('readDate', () => {
  it('reads Unix time and dates with or without zones', () => {
    expect(readDate('1700000000')).toBe('2023-11-14T22:13:20.000Z');
    expect(readDate('1700000000000')).toBe('2023-11-14T22:13:20.000Z');
    expect(readDate('2023-11-14T22:13:20')).toBe('2023-11-14T22:13:20.000Z');
    expect(readDate('2023-11-14T22:13:20+01:00')).toBe('2023-11-14T21:13:20.000Z');
    expect(readDate('Tue, 14 Nov 2023 22:13:20 GMT')).toBe('2023-11-14T22:13:20.000Z');
  });

  it('returns nothing for anything else', () => {
    expect(readDate('')).toBeUndefined();
    expect(readDate('3 hours ago')).toBeUndefined();
    expect(readDate('12')).toBeUndefined();
  });
});
