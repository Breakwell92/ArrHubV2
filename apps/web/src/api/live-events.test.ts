import type { SubscribeOptions } from '@arrhub/contracts/client';
import type { ServerEvent } from '@arrhub/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { effectScope } from 'vue';
import { api } from './index';
import { livePaused, startLiveEvents, useServerEvent } from './live-events';

const connections: {
  send: (event: ServerEvent) => void;
  setConnected: (connected: boolean) => void;
  stop: ReturnType<typeof vi.fn>;
}[] = [];
const latest = () => {
  const connection = connections.at(-1);
  if (!connection) throw new Error('not connected');
  return connection;
};
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  connections.length = 0;
  vi.spyOn(api, 'subscribe').mockImplementation((send, options: SubscribeOptions = {}) => {
    const stopOne = vi.fn();
    const setConnected = (connected: boolean) => options.onConnectedChange?.(connected);
    connections.push({ send, setConnected, stop: stopOne });
    return stopOne;
  });
  stop = startLiveEvents();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

const diskSpace: ServerEvent = { type: 'disk_space', disks: [] };

it('shares one connection, and stops a handler with its scope', () => {
  const scope = effectScope();
  const inScope = vi.fn();
  const other = vi.fn();
  scope.run(() => useServerEvent('disk_space', inScope));
  const stopOther = useServerEvent('disk_space', other);
  latest().send(diskSpace);
  scope.stop();
  latest().send(diskSpace);
  stopOther();
  latest().send(diskSpace);
  expect(inScope).toHaveBeenCalledExactlyOnceWith(diskSpace);
  expect(other).toHaveBeenCalledTimes(2);
  expect(connections).toHaveLength(1);
});

it('keeps going when a handler throws', () => {
  const report = vi.fn();
  vi.stubGlobal('reportError', report);
  const after = vi.fn();
  const stops = [
    useServerEvent('disk_space', () => {
      throw new Error('broken');
    }),
    useServerEvent('disk_space', after),
  ];
  latest().send(diskSpace);
  for (const stopOne of stops) stopOne();
  expect(after).toHaveBeenCalledOnce();
  expect(report).toHaveBeenCalledOnce();
});

it('is paused only after a few seconds without a connection', () => {
  latest().setConnected(true);
  latest().setConnected(false);
  vi.advanceTimersByTime(4000);
  expect(livePaused.value).toBe(false);
  vi.advanceTimersByTime(2000);
  expect(livePaused.value).toBe(true);
  latest().setConnected(true);
  expect(livePaused.value).toBe(false);
});

it('is paused if it never connects', () => {
  vi.advanceTimersByTime(6000);
  expect(livePaused.value).toBe(true);
});

it('asks for a refetch on a new stream, but not when the client resumes one', () => {
  const resync = vi.fn();
  const stopResync = useServerEvent('resync', resync);
  latest().setConnected(true);
  latest().setConnected(false);
  latest().setConnected(true);
  expect(resync).toHaveBeenCalledOnce();
  stopResync();
});

it('reconnects at once when the app is opened again', () => {
  latest().setConnected(true);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(connections).toHaveLength(1);
  const first = latest();
  first.setConnected(false);
  document.dispatchEvent(new Event('visibilitychange'));
  expect(connections).toHaveLength(2);
  expect(first.stop).toHaveBeenCalled();
  latest().setConnected(true);
  first.setConnected(false);
  vi.advanceTimersByTime(6000);
  expect(livePaused.value).toBe(false);
});
