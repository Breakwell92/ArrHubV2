import { describe, expect, it } from 'vitest';
import {
  PickedBySchema,
  ReleasePickSchema,
  ShortlistEntrySchema,
  ShortlistRejectedSchema,
  ShortlistSchema,
} from './search.js';

const uuid = '123e4567-e89b-12d3-a456-426614174000';
const otherUuid = '223e4567-e89b-12d3-a456-426614174000';
const now = '2026-01-02T03:04:05Z';

const entry = {
  releaseId: uuid,
  score: 87,
  reasons: ['matches language preference'],
  meetsRequirements: true,
};

const shortlist = {
  id: uuid,
  titleId: uuid,
  entries: [entry],
  rejected: [],
  createdAt: now,
};

const pick = {
  id: uuid,
  titleId: uuid,
  releaseId: uuid,
  reason: 'best match',
  pickedBy: 'rules',
  createdAt: now,
};

describe('ShortlistEntrySchema', () => {
  it('accepts any finite score', () => {
    expect(ShortlistEntrySchema.safeParse({ ...entry, score: 250 }).success).toBe(true);
    expect(ShortlistEntrySchema.safeParse({ ...entry, score: -12.5 }).success).toBe(true);
  });
  it('rejects non-finite scores', () => {
    expect(ShortlistEntrySchema.safeParse({ ...entry, score: Number.NaN }).success).toBe(false);
    expect(
      ShortlistEntrySchema.safeParse({ ...entry, score: Number.POSITIVE_INFINITY }).success,
    ).toBe(false);
  });
});

describe('ShortlistRejectedSchema', () => {
  it('accepts a rejected release with a reason', () => {
    expect(
      ShortlistRejectedSchema.safeParse({
        releaseId: uuid,
        code: 'language',
        reason: 'wrong language',
      }).success,
    ).toBe(true);
  });
  it('rejects an empty reason', () => {
    expect(
      ShortlistRejectedSchema.safeParse({ releaseId: uuid, code: 'language', reason: '' }).success,
    ).toBe(false);
  });
});

describe('ShortlistSchema', () => {
  it('accepts up to 10 entries', () => {
    const entries = Array.from({ length: 10 }, (_, index) => ({
      ...entry,
      releaseId: `123e4567-e89b-12d3-a456-4266141740${String(index).padStart(2, '0')}`,
    }));
    expect(ShortlistSchema.safeParse({ ...shortlist, entries }).success).toBe(true);
  });
  it('rejects an 11th entry', () => {
    const entries = Array.from({ length: 11 }, (_, index) => ({
      ...entry,
      releaseId: `123e4567-e89b-12d3-a456-4266141740${String(index).padStart(2, '0')}`,
    }));
    expect(ShortlistSchema.safeParse({ ...shortlist, entries }).success).toBe(false);
  });
  it('rejects duplicate entries and releases in both entries and rejected', () => {
    expect(ShortlistSchema.safeParse({ ...shortlist, entries: [entry, entry] }).success).toBe(
      false,
    );
    expect(
      ShortlistSchema.safeParse({
        ...shortlist,
        rejected: [{ releaseId: uuid, code: 'quality', reason: 'bad' }],
      }).success,
    ).toBe(false);
    expect(
      ShortlistSchema.safeParse({
        ...shortlist,
        entries: [{ ...entry, releaseId: otherUuid }],
        rejected: [{ releaseId: uuid, code: 'quality', reason: 'bad' }],
      }).success,
    ).toBe(true);
  });
});

describe('PickedBySchema', () => {
  it('accepts rules, ai and user as plain strings', () => {
    for (const value of ['rules', 'ai', 'user'] as const) {
      expect(PickedBySchema.safeParse(value).success).toBe(true);
    }
  });
  it('rejects other values', () => {
    expect(PickedBySchema.safeParse('auto').success).toBe(false);
  });
});

describe('ReleasePickSchema', () => {
  it('accepts a rules pick', () => {
    expect(ReleasePickSchema.safeParse(pick).success).toBe(true);
  });
  it('accepts an AI pick without a verdict', () => {
    expect(ReleasePickSchema.safeParse({ ...pick, pickedBy: 'ai' }).success).toBe(true);
  });
  it('rejects out-of-range confidence', () => {
    expect(ReleasePickSchema.safeParse({ ...pick, confidence: 1.2 }).success).toBe(false);
  });
});
