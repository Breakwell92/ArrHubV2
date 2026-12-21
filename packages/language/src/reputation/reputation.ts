import type { IndexerId, Reputation } from '@arrhub/contracts';
import { loadGroupHabits, type GroupHabits } from '../stages/name/groups.js';
import type { ReputationPrior } from '../stages/name/name-stage.js';
import type { PostCheckOutcome } from '../stages/postcheck/check.js';
import { claimResults } from './outcome.js';
import { addOutcome, defaultHalfLifeDays, faded, trustOf } from './score.js';

/** Where the counts live. `Database['reputation']` from `@arrhub/db` fits. */
export interface ReputationStore {
  list(): Reputation[];
  save(entry: Reputation): Reputation;
}

export interface LanguageReputationOptions {
  store: ReputationStore;
  /** Defaults to `data/groups.json`, as stage 1 reads it. */
  groups?: GroupHabits;
  halfLifeDays?: number;
  now?: () => Date;
  /** How long a read of the store is reused, when nothing was recorded meanwhile. */
  cacheMs?: number;
}

/** What the rule score is given: the release's group and indexer. */
export interface ReputationRelease {
  indexerId: IndexerId | string;
  parsed: { releaseGroup?: string | undefined };
}

interface Snapshot {
  at: number;
  /** By kind, key without case, and claim. */
  entries: Map<string, Reputation>;
  /** By kind and key without case. */
  owners: Map<string, Reputation[]>;
}

const neutral = 0.5;
const idOf = (kind: Reputation['kind'], key: string, claim: string) =>
  `${kind}\u0000${key.toLowerCase()}\u0000${claim}`;
const ownerOf = (kind: Reputation['kind'], key: string) => `${kind}\u0000${key.toLowerCase()}`;

/**
 * How often each release group and indexer had the audio languages its release names claimed.
 *
 * Stage 5 outcomes go in through `record`. Stage 1 reads `trust` as its prior, and the rule score
 * reads `releaseFit` as its reputation part. Keys match without case, so "Judas" and "judas" are one
 * group, kept under the spelling first seen. See `score.ts` for the fading and the trust formula.
 */
export class LanguageReputation implements ReputationPrior {
  readonly #store: ReputationStore;
  readonly #groups: GroupHabits;
  readonly #halfLifeDays: number;
  readonly #now: () => Date;
  readonly #cacheMs: number;
  #cache: Snapshot | undefined;

  constructor(options: LanguageReputationOptions) {
    this.#store = options.store;
    this.#groups = options.groups ?? loadGroupHabits();
    this.#halfLifeDays = options.halfLifeDays ?? defaultHalfLifeDays;
    this.#now = options.now ?? (() => new Date());
    this.#cacheMs = options.cacheMs ?? 60_000;
  }

  /** Counts a stage 5 outcome for the release group and the indexer. Returns what changed. */
  record(outcome: PostCheckOutcome): Reputation[] {
    const results = claimResults(outcome, this.#groups);
    if (results.length === 0) return [];
    const now = this.#now();
    const { entries } = this.#read(true);
    const saved = results.map(({ kind, key, claim, correct }) =>
      this.#store.save(
        addOutcome(
          entries.get(idOf(kind, key, claim)) ?? { kind, key, claim },
          correct,
          now,
          this.#halfLifeDays,
        ),
      ),
    );
    this.#cache = undefined;
    return saved;
  }

  /** Every entry, with its counts faded to now. Always reads the store. */
  list(): Reputation[] {
    const now = this.#now();
    return [...this.#read(true).entries.values()].map((entry) =>
      faded(entry, now, this.#halfLifeDays),
    );
  }

  /** Stage 1's prior: the share of this claim that proved right, or undefined with no record. */
  trust(kind: Reputation['kind'], key: string, claim: string): number | undefined {
    const entry = this.#read().entries.get(idOf(kind, key, claim));
    return entry && trustOf(faded(entry, this.#now(), this.#halfLifeDays));
  }

  /**
   * The rule score's reputation part, 0 to 1: the release group's record across all its claims,
   * neutral (0.5) for an unknown group or a release with none. The rule score caps what it can give.
   */
  releaseFit(release: ReputationRelease): number {
    const group = release.parsed.releaseGroup;
    if (group === undefined) return neutral;
    const entries = this.#read().owners.get(ownerOf('release_group', group));
    if (!entries) return neutral;
    const now = this.#now();
    let correct = 0;
    let wrong = 0;
    for (const entry of entries) {
      const counts = faded(entry, now, this.#halfLifeDays);
      correct += counts.correct;
      wrong += counts.wrong;
    }
    return trustOf({ correct, wrong });
  }

  #read(fresh = false): Snapshot {
    const at = Date.now();
    if (!fresh && this.#cache && at - this.#cache.at < this.#cacheMs) return this.#cache;
    const entries = new Map<string, Reputation>();
    const owners = new Map<string, Reputation[]>();
    for (const entry of this.#store.list()) {
      const id = idOf(entry.kind, entry.key, entry.claim);
      // `record` keeps one spelling per key, so a second can only come from elsewhere. The first wins.
      if (!entries.has(id)) entries.set(id, entry);
    }
    for (const entry of entries.values()) {
      const owner = ownerOf(entry.kind, entry.key);
      owners.set(owner, [...(owners.get(owner) ?? []), entry]);
    }
    this.#cache = { at, entries, owners };
    return this.#cache;
  }
}
