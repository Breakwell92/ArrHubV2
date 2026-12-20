import { openMemoryDatabase } from '@arrhub/db';
import type { Database } from '@arrhub/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../app/log.js';
import { JobScheduler, overdueDelayMs, stopTimeoutMs } from './jobs.js';

const minute = 60_000;
let database: Database;
let log: string;

const createScheduler = () =>
  new JobScheduler(database.settings, createLogger({ write: (line) => (log += line) }, 'info', []));
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** A job that runs until it is told to end. */
const slowJob = () => {
  const ends: (() => void)[] = [];
  const run = vi.fn(() => new Promise<void>((resolve) => ends.push(resolve)));
  return { run, end: () => ends.shift()?.() };
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-01T12:00:00Z') });
  database = openMemoryDatabase();
  log = '';
});
afterEach(() => {
  vi.useRealTimers();
});

describe('an interval job', () => {
  it('runs soon after the first start, and then at its interval', async () => {
    const jobs = createScheduler();
    const run = vi.fn();
    jobs.every(10 * minute, { name: 'test', run });
    await advance(minute);
    expect(run).not.toHaveBeenCalled();
    jobs.start();
    await advance(overdueDelayMs);
    expect(run).toHaveBeenCalledTimes(1);
    await advance(10 * minute - 1);
    expect(run).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('waits out the rest of its interval after a restart', async () => {
    const before = createScheduler();
    before.every(10 * minute, { name: 'test', run: vi.fn() });
    before.start();
    await advance(overdueDelayMs);
    expect(before.lastRunAt('test')).toEqual(new Date('2026-06-01T12:00:05Z'));
    await before.stop();
    await advance(4 * minute);

    const after = createScheduler();
    const run = vi.fn();
    after.every(10 * minute, { name: 'test', run });
    after.start();
    await advance(6 * minute - 1);
    expect(run).not.toHaveBeenCalled();
    await advance(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs soon after a restart when it is overdue', async () => {
    database.settings.set('jobs.lastRun.test', '2026-06-01T09:00:00.000Z');
    const jobs = createScheduler();
    const run = vi.fn();
    jobs.every(60 * minute, { name: 'test', run });
    jobs.start();
    await advance(overdueDelayMs);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each(['2030-01-01T00:00:00.000Z', 'nonsense'])(
    'is not held back by a last run of %s',
    async (last) => {
      database.settings.set('jobs.lastRun.test', last);
      const jobs = createScheduler();
      const run = vi.fn();
      jobs.every(minute, { name: 'test', run });
      jobs.start();
      await advance(minute);
      expect(run).toHaveBeenCalledTimes(1);
    },
  );

  it('never overlaps itself, however long it takes', async () => {
    const jobs = createScheduler();
    const { run, end } = slowJob();
    jobs.every(minute, { name: 'test', run });
    jobs.start();
    await advance(5 * minute);
    expect(run).toHaveBeenCalledTimes(1);
    expect(jobs.runNow('test')).toBe(false);
    end();
    await advance(0);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('carries on after a failure, which is logged', async () => {
    const jobs = createScheduler();
    const run = vi.fn(() => {
      throw new Error('no answer');
    });
    jobs.every(minute, { name: 'test', run });
    jobs.start();
    await advance(overdueDelayMs);
    expect(log).toContain('job failed');
    expect(log).toContain('no answer');
    await advance(minute);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('carries on when its last run can not be saved', async () => {
    const jobs = createScheduler();
    const run = vi.fn();
    vi.spyOn(database.settings, 'set').mockImplementation(() => {
      throw new Error('disk full');
    });
    jobs.every(minute, { name: 'test', run });
    jobs.start();
    await advance(overdueDelayMs + minute);
    expect(run).toHaveBeenCalledTimes(2);
    expect(log).toContain('disk full');
  });

  it('can be started early, which moves the next run', async () => {
    const jobs = createScheduler();
    const run = vi.fn();
    jobs.every(10 * minute, { name: 'test', run });
    jobs.start();
    await advance(overdueDelayMs + 5 * minute);
    expect(jobs.runNow('test')).toBe(true);
    await advance(0);
    expect(run).toHaveBeenCalledTimes(2);
    await advance(10 * minute - 1);
    expect(run).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('needs a name of its own and an interval a timer can hold', () => {
    const jobs = createScheduler();
    jobs.every(minute, { name: 'test', run: vi.fn() });
    expect(() => {
      jobs.every(minute, { name: 'test', run: vi.fn() });
    }).toThrow('already a job named test');
    for (const ms of [0, -1, Number.NaN, 30 * 24 * 60 * minute]) {
      expect(() => {
        jobs.every(ms, { name: 'other', run: vi.fn() });
      }).toThrow(RangeError);
    }
    expect(() => jobs.runNow('missing')).toThrow('no job named missing');
  });
});

describe('a one-off job', () => {
  it('runs once, after its delay, and can then be asked for again', async () => {
    const jobs = createScheduler();
    const run = vi.fn();
    jobs.start();
    expect(jobs.once({ name: 'test', run }, minute)).toBe(true);
    expect(jobs.once({ name: 'test', run }, minute)).toBe(false);
    await advance(minute - 1);
    expect(run).not.toHaveBeenCalled();
    await advance(10 * minute);
    expect(run).toHaveBeenCalledTimes(1);
    expect(jobs.lastRunAt('test')).toEqual(new Date('2026-06-01T12:01:00Z'));
    expect(jobs.once({ name: 'test', run })).toBe(true);
    await advance(0);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('can not take the name of an interval job', () => {
    const jobs = createScheduler();
    jobs.every(minute, { name: 'test', run: vi.fn() });
    expect(() => jobs.once({ name: 'test', run: vi.fn() })).toThrow('runNow');
  });
});

describe('stop', () => {
  it('aborts a running job, waits for it, and leaves it overdue', async () => {
    const jobs = createScheduler();
    let ended = false;
    jobs.every(minute, {
      name: 'test',
      run: ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            setTimeout(() => {
              ended = true;
              reject(signal.reason as Error);
            }, 100);
          });
        }),
    });
    jobs.start();
    await advance(overdueDelayMs);
    const stopped = jobs.stop();
    await advance(100);
    await stopped;
    expect(ended).toBe(true);
    expect(jobs.lastRunAt('test')).toBeUndefined();
    expect(log).not.toContain('job failed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not wait for ever, and starts nothing new', async () => {
    const jobs = createScheduler();
    const { run } = slowJob();
    jobs.every(minute, { name: 'stuck', run });
    const later = vi.fn();
    jobs.once({ name: 'later', run: later }, minute);
    jobs.start();
    await advance(overdueDelayMs);
    const stopped = jobs.stop();
    await advance(stopTimeoutMs);
    await stopped;
    expect(log).toContain('"jobs":["stuck"]');
    expect(jobs.once({ name: 'new', run: later })).toBe(false);
    expect(jobs.runNow('later')).toBe(false);
    await advance(10 * minute);
    expect(later).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
