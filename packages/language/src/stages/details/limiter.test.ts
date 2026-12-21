import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeyedLimiter } from './limiter.js';

describe('KeyedLimiter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('spaces out starts per key, and keys apart', async () => {
    const limiter = new KeyedLimiter(1000);
    const started: string[] = [];
    const go = (key: string, name: string) =>
      limiter.wait(key).then(() => started.push(`${name}@${String(Date.now() - start)}`));
    const start = Date.now();
    const all = Promise.all([go('a', 'a1'), go('a', 'a2'), go('b', 'b1'), go('a', 'a3')]);
    await vi.advanceTimersByTimeAsync(2500);
    await all;
    expect(started).toEqual(['a1@0', 'b1@0', 'a2@1000', 'a3@2000']);
  });

  it('lets a caller give up without using a turn', async () => {
    const limiter = new KeyedLimiter(1000);
    const start = Date.now();
    await limiter.wait('a');
    const controller = new AbortController();
    const gaveUp = limiter.wait('a', controller.signal);
    const next = limiter.wait('a').then(() => Date.now() - start);
    controller.abort(new Error('stop'));
    await expect(gaveUp).rejects.toThrow('stop');
    await vi.advanceTimersByTimeAsync(1000);
    expect(await next).toBe(1000);
  });
});
