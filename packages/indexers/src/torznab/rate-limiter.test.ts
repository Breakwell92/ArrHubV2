import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiter } from './rate-limiter.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The times, in ms from now, at which each caller may start. */
async function startTimes(limiter: RateLimiter, signals: (AbortSignal | undefined)[]) {
  const start = performance.now();
  const times: (number | string)[] = [];
  signals.forEach((signal, index) => {
    limiter.wait(signal).then(
      () => (times[index] = performance.now() - start),
      (error: unknown) =>
        (times[index] = `${String(error)} at ${String(performance.now() - start)}`),
    );
  });
  await vi.advanceTimersByTimeAsync(10_000);
  return times;
}

describe('RateLimiter', () => {
  it('spaces requests out, and starts at once after a quiet time', async () => {
    const limiter = new RateLimiter(1000);
    expect(await startTimes(limiter, [undefined, undefined, undefined])).toEqual([0, 1000, 2000]);
    expect(await startTimes(limiter, [undefined])).toEqual([0]);
  });

  it('rejects a waiting caller as soon as it aborts, without using its turn', async () => {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort('stopped');
    }, 300);
    const signals = [undefined, undefined, controller.signal, undefined];
    expect(await startTimes(new RateLimiter(1000), signals)).toEqual([
      0,
      1000,
      'stopped at 300',
      2000,
    ]);
  });

  it('lets the next caller go when the one at the front gives up', async () => {
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort('stopped');
    }, 300);
    const signals = [undefined, controller.signal, undefined, AbortSignal.abort('never')];
    expect(await startTimes(new RateLimiter(1000), signals)).toEqual([
      0,
      'stopped at 300',
      1000,
      'never at 0',
    ]);
  });
});
