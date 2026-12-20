import type { ServerEvent } from '@arrhub/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../app/log.js';
import { EventBus, historySize } from './event-bus.js';

const createBus = () => {
  const write = vi.fn<(line: string) => void>();
  return { bus: new EventBus(createLogger({ write }, 'info', [])), write };
};
const disk = (freeBytes: number): ServerEvent => ({
  type: 'disk_space',
  disks: [{ path: '/media', freeBytes, totalBytes: 1000 }],
});

describe('EventBus', () => {
  it('tells everyone listening, until they stop', () => {
    const { bus } = createBus();
    const listener = vi.fn();
    const stop = bus.subscribe(listener);
    bus.publish(disk(1));
    expect(listener).toHaveBeenCalledExactlyOnceWith({ id: bus.currentId, event: disk(1) });
    stop();
    bus.publish(disk(2));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('replays what came after an id', () => {
    const { bus } = createBus();
    const start = bus.currentId;
    expect(bus.since(start)).toEqual([]);
    bus.publish(disk(1));
    const first = bus.currentId;
    bus.publish(disk(2));
    expect(bus.since(start)?.map(({ event }) => event)).toEqual([disk(1), disk(2)]);
    expect(bus.since(first)).toEqual([{ id: bus.currentId, event: disk(2) }]);
    expect(bus.since(bus.currentId)).toEqual([]);
  });

  it('knows when it can not replay', () => {
    const { bus } = createBus();
    const start = bus.currentId;
    bus.publish(disk(0));
    const first = bus.currentId;
    for (let count = 1; count <= historySize; count += 1) bus.publish(disk(count));
    expect(bus.since(start)).toBeUndefined();
    expect(bus.since(first)).toHaveLength(historySize);
    for (const id of ['', '1', `${bus.currentId}0`, createBus().bus.currentId]) {
      expect(bus.since(id)).toBeUndefined();
    }
  });

  it('keeps an event that breaks the contract to itself', () => {
    const { bus, write } = createBus();
    const listener = vi.fn();
    bus.subscribe(listener);
    const leaky = { ...disk(1), apiKey: 'hunter2' };
    bus.publish(leaky);
    expect(listener).not.toHaveBeenCalled();
    expect(write.mock.calls.join('')).toContain('an event broke its contract');
    expect(write.mock.calls.join('')).not.toContain('hunter2');
  });

  it('carries on when a listener fails', () => {
    const { bus, write } = createBus();
    const listener = vi.fn();
    bus.subscribe(() => {
      throw new Error('broken');
    });
    bus.subscribe(listener);
    bus.publish(disk(1));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(write.mock.calls.join('')).toContain('an event listener failed');
  });
});
