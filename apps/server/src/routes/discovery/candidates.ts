import { randomBytes } from 'node:crypto';
import type { CandidateHandle, MetadataResult } from '@arrhub/contracts';

/** How long a handle lasts: long enough to talk about a title and add it. */
export const candidateTtlMs = 60 * 60 * 1000;
/** The most handles kept at once. The oldest go first. */
export const maxCandidates = 2000;

export interface StoredCandidate {
  handle: CandidateHandle;
  /** What the provider said, kept on the server for the person's screen and for adding. */
  result: MetadataResult & { mediaType: 'film' | 'series' };
  expiresAt: number;
}

/**
 * Opaque, short-lived handles for films and series the server found, kept in memory. A handle
 * says nothing about the title: it is random, so the model can't learn a TMDB id from it. A
 * restart forgets them all, and the model looks the title up again.
 */
export class CandidateStore {
  readonly #entries = new Map<CandidateHandle, StoredCandidate>();
  readonly #now: () => number;
  readonly #ttlMs: number;
  readonly #max: number;

  constructor({
    now = Date.now,
    ttlMs = candidateTtlMs,
    max = maxCandidates,
  }: { now?: () => number; ttlMs?: number; max?: number } = {}) {
    this.#now = now;
    this.#ttlMs = ttlMs;
    this.#max = max;
  }

  add(result: StoredCandidate['result']): StoredCandidate {
    this.#sweep();
    while (this.#entries.size >= this.#max) {
      const oldest = this.#entries.keys().next();
      if (oldest.done === true) break;
      this.#entries.delete(oldest.value);
    }
    const handle: CandidateHandle = `cand_${randomBytes(16).toString('base64url')}`;
    const stored = { handle, result, expiresAt: this.#now() + this.#ttlMs };
    this.#entries.set(handle, stored);
    return stored;
  }

  /** Undefined once the handle has expired, or if it never existed. */
  get(handle: string): StoredCandidate | undefined {
    const stored = this.#entries.get(handle);
    if (!stored) return undefined;
    if (stored.expiresAt <= this.#now()) {
      this.#entries.delete(handle);
      return undefined;
    }
    return stored;
  }

  get size(): number {
    return this.#entries.size;
  }

  /** Entries are kept in the order they were added, so expired ones are at the front. */
  #sweep() {
    const now = this.#now();
    for (const [handle, stored] of this.#entries) {
      if (stored.expiresAt > now) break;
      this.#entries.delete(handle);
    }
  }
}
