import type { Database } from '@arrhub/db';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';

export interface JobContext {
  /** Aborts when the server stops. Pass it on to anything slow. */
  signal: AbortSignal;
  log: FastifyBaseLogger;
}

export interface Job {
  /** Fixed, such as `indexers.health`, because its last run is stored under it for good. */
  name: string;
  run: (context: JobContext) => unknown;
}

interface Entry {
  job: Job;
  /** Absent for a job that runs once. */
  everyMs?: number;
  /** How long a job that runs once waits first. */
  delayMs?: number;
  timer?: NodeJS.Timeout;
  running?: Promise<void>;
}

/** An overdue job waits this long at the start, so the server answers requests first. */
export const overdueDelayMs = 5_000;
export const stopTimeoutMs = 5_000;
// setTimeout fires at once when given more than this.
const maxDelayMs = 2 ** 31 - 1;

const checkDelay = (name: string, ms: number, min: number) => {
  if (ms >= min && ms <= maxDelayMs) return;
  throw new RangeError(`Job ${name} can't wait ${String(ms)} ms. The most is 24 days`);
};

const settingKey = (name: string) => `jobs.lastRun.${name}`;

/** Runs work in the background. A job never overlaps itself, and a failure is only logged. */
export class JobScheduler {
  readonly #settings: Database['settings'];
  readonly #log: FastifyBaseLogger;
  readonly #entries = new Map<string, Entry>();
  readonly #stopping = new AbortController();
  #started = false;

  constructor(settings: Database['settings'], log: FastifyBaseLogger) {
    this.#settings = settings;
    this.#log = log;
  }

  /** Runs a job at an interval, counted from the start of one run to the start of the next. */
  every(everyMs: number, job: Job): void {
    checkDelay(job.name, everyMs, 1);
    if (this.#entries.has(job.name)) throw new Error(`There is already a job named ${job.name}`);
    this.#add({ job, everyMs });
  }

  /**
   * Runs a job once, in the background. Returns false, and does nothing, while one with the same
   * name is waiting or running. One that hasn't run when the server stops is forgotten.
   */
  once(job: Job, delayMs = 0): boolean {
    checkDelay(job.name, delayMs, 0);
    const existing = this.#entries.get(job.name);
    if (existing?.everyMs !== undefined) {
      throw new Error(`${job.name} is an interval job. Start it with runNow`);
    }
    if (existing || this.#stopping.signal.aborted) return false;
    this.#add({ job, delayMs });
    return true;
  }

  /** Starts a job without waiting for its time. Returns false if it is already running. */
  runNow(name: string): boolean {
    const entry = this.#entries.get(name);
    if (!entry) throw new Error(`There is no job named ${name}`);
    if (entry.running || this.#stopping.signal.aborted) return false;
    clearTimeout(entry.timer);
    this.#run(entry);
    return true;
  }

  /** When the last run that ended, well or badly, began. Kept over restarts. */
  lastRunAt(name: string): Date | undefined {
    const time = Date.parse(this.#settings.get(settingKey(name), z.string()) ?? '');
    return Number.isNaN(time) ? undefined : new Date(time);
  }

  start(): void {
    if (this.#started || this.#stopping.signal.aborted) return;
    this.#started = true;
    for (const entry of this.#entries.values()) if (!entry.running) this.#scheduleFirst(entry);
  }

  /** Aborts what is running, and waits a few seconds for it to finish. */
  async stop(): Promise<void> {
    this.#stopping.abort(new Error('the server is stopping'));
    const entries = [...this.#entries.values()];
    for (const { timer } of entries) clearTimeout(timer);

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        const jobs = entries
          .filter((entry) => entry.running !== undefined)
          .map(({ job }) => job.name);
        this.#log.warn({ jobs }, 'some jobs did not stop in time');
        resolve();
      }, stopTimeoutMs);
    });
    await Promise.race([Promise.all(entries.flatMap(({ running }) => running ?? [])), timeout]);
    clearTimeout(timer);
  }

  #add(entry: Entry): void {
    this.#entries.set(entry.job.name, entry);
    if (this.#started && !this.#stopping.signal.aborted) this.#scheduleFirst(entry);
  }

  #scheduleFirst(entry: Entry): void {
    const { everyMs, delayMs = 0, job } = entry;
    if (everyMs === undefined) {
      this.#schedule(entry, delayMs);
      return;
    }
    const last = this.lastRunAt(job.name)?.getTime() ?? 0;
    // Never more than one interval away, even if the clock was wrong at the last run.
    const due = Math.min(last + everyMs - Date.now(), everyMs);
    this.#schedule(entry, Math.max(due, Math.min(everyMs, overdueDelayMs)));
  }

  #schedule(entry: Entry, delayMs: number): void {
    entry.timer = setTimeout(() => {
      this.#run(entry);
    }, delayMs);
  }

  #run(entry: Entry): void {
    entry.running = this.#execute(entry);
  }

  async #execute(entry: Entry): Promise<void> {
    const { job, everyMs } = entry;
    const { signal } = this.#stopping;
    const log = this.#log.child({ job: job.name });
    const startedAt = Date.now();
    // The caller records this run before the job can end.
    await Promise.resolve();
    try {
      log.debug('job started');
      await job.run({ signal, log });
      log.debug({ ms: Date.now() - startedAt }, 'job finished');
    } catch (error) {
      if (signal.aborted) log.info('job stopped with the server');
      else log.error({ err: error }, 'job failed');
    }
    delete entry.running;
    // A run that was cut short doesn't count, so it is overdue after the restart.
    if (signal.aborted) return;
    try {
      this.#settings.set(settingKey(job.name), new Date(startedAt).toISOString());
    } catch (error) {
      log.error({ err: error }, "the job's last run could not be saved");
    }
    if (everyMs === undefined) this.#entries.delete(job.name);
    // Not before start, which schedules every job itself.
    else if (this.#started) {
      const due = startedAt + everyMs - Date.now();
      this.#schedule(entry, Math.max(0, Math.min(due, everyMs)));
    }
  }
}
