export interface AttemptRules {
  /** How many failures are free. */
  free: number;
  /** The wait after the first failure past those. It doubles with each one after. */
  firstWaitMs: number;
  maxWaitMs: number;
}

interface Entry {
  failures: number;
  blockedUntil: number;
  lastAt: number;
}

const forgetAfterMs = 24 * 60 * 60_000;
const maxEntries = 10_000;

/**
 * Slows down guessing. Each try counts as a failure from the moment it starts, so many at once
 * gain nothing, and `succeeded` takes it back.
 */
export class Attempts {
  readonly #entries = new Map<string, Entry>();
  readonly #rules: AttemptRules;
  readonly #now: () => number;

  constructor(rules: AttemptRules, now: () => number = Date.now) {
    this.#rules = rules;
    this.#now = now;
  }

  /** Milliseconds until this key may try again, or 0 when it may now. */
  waitMs(key: string): number {
    return Math.max(0, (this.#entries.get(key)?.blockedUntil ?? 0) - this.#now());
  }

  /** Counts a try. */
  started(key: string): void {
    const now = this.#now();
    const known = this.#entries.get(key);
    const failures = known && now - known.lastAt < forgetAfterMs ? known.failures + 1 : 1;
    const { free, firstWaitMs, maxWaitMs } = this.#rules;
    const over = failures - free;
    const wait = over < 0 ? 0 : Math.min(maxWaitMs, firstWaitMs * 2 ** Math.min(over, 30));
    // Put last, so the map stays in the order they were last seen.
    this.#entries.delete(key);
    this.#entries.set(key, { failures, blockedUntil: now + wait, lastAt: now });
    if (this.#entries.size > maxEntries) {
      const [oldest] = this.#entries.keys();
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
  }

  succeeded(key: string): void {
    this.#entries.delete(key);
  }
}
