/** Lets one request start per interval, in the order they asked. */
export class RateLimiter {
  readonly #intervalMs: number;
  #lastStart = -Infinity;
  #queue: Promise<void> = Promise.resolve();

  constructor(intervalMs: number) {
    this.#intervalMs = intervalMs;
  }

  /** Resolves when the caller may start. A caller that gives up doesn't use a turn. */
  async wait(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const turn = this.#queue.then(async () => {
      const waitMs = this.#lastStart + this.#intervalMs - performance.now();
      if (waitMs > 0) await sleep(waitMs, signal);
      if (!signal?.aborted) this.#lastStart = performance.now();
    });
    this.#queue = turn;
    await orAborted(turn, signal);
  }
}

/** The promise's outcome, or a rejection with the signal's reason if that comes first. */
export async function orAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  let abort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    abort = () => {
      reject(signal.reason as Error);
    };
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    signal.removeEventListener('abort', abort);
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
