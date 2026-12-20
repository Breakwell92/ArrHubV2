import { describe, expect, it } from 'vitest';
import {
  ConfidenceSchema,
  FileHashSchema,
  HashSchema,
  InfoHashSchema,
  IsoDateSchema,
  IsoDateTimeSchema,
  NonEmptyStringSchema,
  UniqueStringsSchema,
  UrlSchema,
} from './common.js';

describe('IsoDateTimeSchema', () => {
  it('accepts ISO 8601 datetimes with Z and offset', () => {
    expect(IsoDateTimeSchema.safeParse('2026-01-02T03:04:05Z').success).toBe(true);
    expect(IsoDateTimeSchema.safeParse('2026-01-02T03:04:05+02:00').success).toBe(true);
  });
  it('rejects date-only and garbage', () => {
    expect(IsoDateTimeSchema.safeParse('2026-01-02').success).toBe(false);
    expect(IsoDateTimeSchema.safeParse('not-a-date').success).toBe(false);
  });
});

describe('IsoDateSchema', () => {
  it('accepts an ISO date', () => {
    expect(IsoDateSchema.safeParse('2026-01-02').success).toBe(true);
  });
  it('rejects datetimes and garbage', () => {
    expect(IsoDateSchema.safeParse('2026-01-02T03:04:05Z').success).toBe(false);
    expect(IsoDateSchema.safeParse('01/02/2026').success).toBe(false);
  });
});

describe('NonEmptyStringSchema', () => {
  it('accepts a non-empty string', () => {
    expect(NonEmptyStringSchema.safeParse('hello').success).toBe(true);
  });
  it('rejects empty and non-strings', () => {
    expect(NonEmptyStringSchema.safeParse('').success).toBe(false);
    expect(NonEmptyStringSchema.safeParse(3).success).toBe(false);
  });
});

describe('UrlSchema', () => {
  it('accepts an absolute URL', () => {
    expect(UrlSchema.safeParse('https://example.com/x.torrent').success).toBe(true);
  });
  it('rejects relative and invalid URLs', () => {
    expect(UrlSchema.safeParse('/x.torrent').success).toBe(false);
    expect(UrlSchema.safeParse('not a url').success).toBe(false);
  });
  it('rejects schemes that could run script in a link', () => {
    expect(UrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(UrlSchema.safeParse('data:text/html,x').success).toBe(false);
  });
});

describe('HashSchema', () => {
  it('accepts a 64-character hex hash', () => {
    expect(HashSchema.safeParse('a'.repeat(64)).success).toBe(true);
  });
  it('rejects 40-character and non-hex hashes', () => {
    expect(HashSchema.safeParse('a'.repeat(40)).success).toBe(false);
    expect(HashSchema.safeParse('g'.repeat(64)).success).toBe(false);
  });
});

describe('InfoHashSchema', () => {
  it('accepts exactly 40 and exactly 64 hex characters', () => {
    expect(InfoHashSchema.safeParse('A'.repeat(40)).success).toBe(true);
    expect(InfoHashSchema.safeParse('a'.repeat(64)).success).toBe(true);
  });
  it('rejects other lengths and non-hex', () => {
    expect(InfoHashSchema.safeParse('a'.repeat(41)).success).toBe(false);
    expect(InfoHashSchema.safeParse('z'.repeat(40)).success).toBe(false);
    expect(InfoHashSchema.safeParse('').success).toBe(false);
  });
});

describe('ConfidenceSchema', () => {
  it('accepts values from 0 to 1 inclusive', () => {
    expect(ConfidenceSchema.safeParse(0).success).toBe(true);
    expect(ConfidenceSchema.safeParse(0.5).success).toBe(true);
    expect(ConfidenceSchema.safeParse(1).success).toBe(true);
  });
  it('rejects out-of-range values', () => {
    expect(ConfidenceSchema.safeParse(-0.1).success).toBe(false);
    expect(ConfidenceSchema.safeParse(1.1).success).toBe(false);
    expect(ConfidenceSchema.safeParse('0.5').success).toBe(false);
  });
});

describe('UniqueStringsSchema', () => {
  it('accepts unique non-empty strings', () => {
    expect(UniqueStringsSchema.safeParse(['a', 'b']).success).toBe(true);
  });
  it('rejects duplicates and empty strings', () => {
    expect(UniqueStringsSchema.safeParse(['a', 'a']).success).toBe(false);
    expect(UniqueStringsSchema.safeParse(['']).success).toBe(false);
  });
});

describe('FileHashSchema', () => {
  it('accepts a non-empty hash string', () => {
    expect(FileHashSchema.safeParse('sha256:abc').success).toBe(true);
  });
  it('rejects empty strings', () => {
    expect(FileHashSchema.safeParse('').success).toBe(false);
  });
});
