import { describe, expect, it } from 'vitest';
import {
  dailyAttempts,
  failedRetryMs,
  maxAttempts,
  nextSearchAt,
  retryAfterFailure,
} from './schedule.js';

const day = 24 * 60 * 60_000;
const from = new Date('2026-12-21T10:00:00.000Z');
const after = (date: Date | undefined) => (date ? date.getTime() - from.getTime() : undefined);

describe('nextSearchAt', () => {
  it('searches daily for a week, then weekly, then gives up', () => {
    expect(after(nextSearchAt(1, from))).toBe(day);
    expect(after(nextSearchAt(dailyAttempts - 1, from))).toBe(day);
    expect(after(nextSearchAt(dailyAttempts, from))).toBe(7 * day);
    expect(after(nextSearchAt(maxAttempts - 1, from))).toBe(7 * day);
    expect(nextSearchAt(maxAttempts, from)).toBeUndefined();
    expect(nextSearchAt(0, from)).toBeUndefined();
  });
});

describe('retryAfterFailure', () => {
  it('waits a few hours, or until the limit resets, but never more than a day', () => {
    expect(after(retryAfterFailure(from))).toBe(failedRetryMs);
    expect(after(retryAfterFailure(from, new Date(from.getTime() + 60_000)))).toBe(60_000);
    expect(after(retryAfterFailure(from, new Date(from.getTime() + 9 * day)))).toBe(day);
    expect(after(retryAfterFailure(from, new Date(from.getTime() - day)))).toBe(0);
  });
});
