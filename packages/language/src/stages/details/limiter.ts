/** Lets one request per key start each interval, in the order they asked. */
export class KeyedLimiter {
  readonly #intervalMs: number;
  readonly #queues = new Map<string, Promise<void>>();
  readonly #lastStart = new Map<string, number>();

  constructor(intervalMs: number) {
    this.#intervalMs = intervalMs;
  }

  /** Resolves when the caller may start. One that gives up while waiting doesn't use a turn. */
  async wait(key: string, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const turn = (this.#queues.get(key) ?? Promise.resolve()).then(async () => {
      const waitMs = (this.#lastStart.get(key) ?? -Infinity) + this.#intervalMs - Date.now();
      if (waitMs > 0) await sleep(waitMs, signal);
      if (!signal?.aborted) this.#lastStart.set(key, Date.now());
    });
    this.#queues.set(key, turn);
    await turn;
    if (this.#queues.get(key) === turn) this.#queues.delete(key);
    signal?.throwIfAborted();
  }
}

/** Ends early, without an error, when the signal aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}
