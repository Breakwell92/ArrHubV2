import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Slots, sleep } from './slots.js';

describe('Slots', () => {
  it('lets a few run at once, the rest in order', async () => {
    const slots = new Slots(2);
    const started: string[] = [];
    const frees = new Map<string, () => void>();
    const go = (name: string) =>
      slots.take().then((free) => {
        started.push(name);
        frees.set(name, free);
      });
    const all = ['a', 'b', 'c', 'd'].map(go);
    await Promise.all(all.slice(0, 2));
    expect(started).toEqual(['a', 'b']);
    frees.get('b')?.();
    frees.get('b')?.();
    await all[2];
    expect(started).toEqual(['a', 'b', 'c']);
    frees.get('a')?.();
    await all[3];
    expect(started).toEqual(['a', 'b', 'c', 'd']);
  });

  it('lets a waiter give up without using a turn', async () => {
    const slots = new Slots(1);
    const free = await slots.take();
    const controller = new AbortController();
    const gaveUp = slots.take(controller.signal);
    const next = slots.take();
    controller.abort(new Error('stop'));
    await expect(gaveUp).rejects.toThrow('stop');
    free();
    await expect(next).resolves.toBeTypeOf('function');
  });

  it('needs a size of at least 1', () => {
    expect(() => new Slots(0)).toThrow();
  });
});

describe('sleep', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits, or rejects when aborted', async () => {
    const controller = new AbortController();
    const done = sleep(1000, controller.signal);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(done).resolves.toBeUndefined();
    const stopped = sleep(1000, controller.signal);
    controller.abort(new Error('stop'));
    await expect(stopped).rejects.toThrow('stop');
  });
});
