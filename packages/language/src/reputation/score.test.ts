import type { Reputation } from '@arrhub/contracts';
import { describe, expect, it } from 'vitest';
import { addOutcome, faded, fadeFactor, trustOf } from './score.js';

const day = 24 * 60 * 60 * 1000;
const start = new Date('2026-01-01T00:00:00.000Z');
const after = (days: number) => new Date(start.getTime() + days * day);
const key = { kind: 'release_group', key: 'Judas', claim: 'dual_audio' } as const;

describe('fading', () => {
  it('halves a count every 90 days', () => {
    expect(fadeFactor(start, start)).toBe(1);
    expect(fadeFactor(start, after(90))).toBeCloseTo(0.5);
    expect(fadeFactor(start, after(180))).toBeCloseTo(0.25);
    expect(fadeFactor(start.toISOString(), after(365))).toBeCloseTo(1 / 16.7, 3);
    expect(fadeFactor(start, after(10), 10)).toBeCloseTo(0.5);
  });

  it('never grows a count when the clock is behind', () => {
    expect(fadeFactor(after(5), start)).toBe(1);
  });

  it('fades both counts and keeps the time they were stored', () => {
    const entry: Reputation = { ...key, correct: 8, wrong: 4, updatedAt: start.toISOString() };
    expect(faded(entry, after(90))).toEqual({ ...entry, correct: 4, wrong: 2 });
  });
});

describe('adding an outcome', () => {
  it('starts from nothing', () => {
    expect(addOutcome(key, true, start)).toEqual({
      ...key,
      correct: 1,
      wrong: 0,
      updatedAt: start.toISOString(),
    });
    expect(addOutcome(key, false, start)).toMatchObject({ correct: 0, wrong: 1 });
  });

  it('fades what was stored before counting the new one', () => {
    const stored = addOutcome(addOutcome(key, false, start), false, start);
    expect(stored).toMatchObject({ correct: 0, wrong: 2 });
    const later = addOutcome(stored, true, after(90));
    expect(later.correct).toBe(1);
    expect(later.wrong).toBeCloseTo(1);
    expect(later.updatedAt).toBe(after(90).toISOString());
  });

  it('lets an old mistake fade under newer right claims', () => {
    let entry = addOutcome(key, false, start);
    for (let month = 1; month <= 12; month += 1) entry = addOutcome(entry, true, after(month * 30));
    expect(entry.wrong).toBeLessThan(0.07);
    expect(trustOf(entry)).toBeGreaterThan(0.75);
  });
});

describe('trust', () => {
  it('is neutral with no outcomes and needs several to move far', () => {
    expect(trustOf({ correct: 0, wrong: 0 })).toBe(0.5);
    expect(trustOf({ correct: 0, wrong: 1 })).toBeCloseTo(0.4);
    expect(trustOf({ correct: 0, wrong: 3 })).toBeCloseTo(2 / 7);
    expect(trustOf({ correct: 0, wrong: 10 })).toBeCloseTo(1 / 7);
    expect(trustOf({ correct: 10, wrong: 0 })).toBeCloseTo(6 / 7);
    expect(trustOf({ correct: 1000, wrong: 0 })).toBeLessThan(1);
  });
});
