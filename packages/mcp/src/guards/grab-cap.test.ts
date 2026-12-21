import { describe, expect, it } from 'vitest';
import { GrabCap } from './grab-cap.js';

describe('GrabCap', () => {
  it('lets the cap of grabs through each day, and starts again the next', () => {
    let now = new Date(2026, 11, 21, 9, 0);
    const cap = new GrabCap(() => now);
    expect(cap.take(2)).toBeTypeOf('function');
    expect(cap.take(2)).toBeTypeOf('function');
    expect(cap.take(2)).toBeUndefined();
    expect(cap.left(2)).toBe(0);
    expect(cap.left(5)).toBe(3);
    now = new Date(2026, 11, 21, 23, 59);
    expect(cap.take(2)).toBeUndefined();
    now = new Date(2026, 11, 22, 0, 1);
    expect(cap.used()).toBe(0);
    expect(cap.left(2)).toBe(2);
  });

  it('takes the grab back once when it fails, but not into another day', () => {
    let now = new Date(2026, 11, 21, 23, 0);
    const cap = new GrabCap(() => now);
    const giveBack = cap.take(1);
    giveBack?.();
    giveBack?.();
    expect(cap.used()).toBe(0);
    const late = cap.take(1);
    now = new Date(2026, 11, 22, 0, 30);
    cap.take(1);
    late?.();
    expect(cap.used()).toBe(1);
  });

  it('allows nothing at 0', () => {
    expect(new GrabCap().take(0)).toBeUndefined();
  });
});
