import { and, eq, gt, lte } from 'drizzle-orm';
import type { Context } from '../context.js';
import { cache } from '../schema/cache.js';

/** A JSON value that is the same after a round trip. */
export type CacheValue = object | string | number | boolean;

/**
 * Answers from outside services, by namespace and key, each with its own lifetime. Never store a
 * secret, or a key that holds one.
 */
export class CacheRepository {
  constructor(private readonly context: Context) {}

  /** Undefined when there is nothing, or it has expired. */
  get(namespace: string, key: string): unknown {
    const row = this.context.db
      .select({ value: cache.value })
      .from(cache)
      .where(
        and(
          eq(cache.namespace, namespace),
          eq(cache.key, key),
          gt(cache.expiresAt, this.context.now()),
        ),
      )
      .get();
    return row?.value;
  }

  /** Keeps the value for `ttlSeconds`, replacing what was there. */
  set(namespace: string, key: string, value: CacheValue, ttlSeconds: number): void {
    if (!(ttlSeconds > 0)) throw new RangeError('A cache entry must live for some time');
    const expiresAt = new Date(Date.parse(this.context.now()) + ttlSeconds * 1000).toISOString();
    const row = { namespace, key, value, expiresAt };
    this.context.db
      .insert(cache)
      .values(row)
      .onConflictDoUpdate({ target: [cache.namespace, cache.key], set: { value, expiresAt } })
      .run();
  }

  delete(namespace: string, key: string): void {
    this.context.db
      .delete(cache)
      .where(and(eq(cache.namespace, namespace), eq(cache.key, key)))
      .run();
  }

  /** Deletes every expired entry, and returns how many there were. */
  prune(): number {
    return this.context.db.delete(cache).where(lte(cache.expiresAt, this.context.now())).run()
      .changes;
  }
}
