import { ReputationSchema } from '@arrhub/contracts';
import type { Reputation } from '@arrhub/contracts';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Context } from '../context.js';
import { reputation } from '../schema/reputation.js';
import { fromRow } from './rows.js';

export class ReputationRepository {
  constructor(private readonly context: Context) {}

  /** Undefined until the first outcome is recorded. */
  get(kind: Reputation['kind'], key: string, claim: string): Reputation | undefined {
    const row = this.context.db
      .select()
      .from(reputation)
      .where(and(eq(reputation.kind, kind), eq(reputation.key, key), eq(reputation.claim, claim)))
      .get();
    return row && fromRow(ReputationSchema, row);
  }

  list(): Reputation[] {
    return this.context.db
      .select()
      .from(reputation)
      .orderBy(asc(reputation.kind), asc(reputation.key), asc(reputation.claim))
      .all()
      .map((row) => fromRow(ReputationSchema, row));
  }

  /**
   * Stores an entry's counts as they are, in place of what was there. For a caller that keeps its
   * own arithmetic, such as the language engine's fading of old outcomes.
   */
  save(entry: Reputation): Reputation {
    const value = ReputationSchema.parse(entry);
    const row = this.context.db
      .insert(reputation)
      .values(value)
      .onConflictDoUpdate({
        target: [reputation.kind, reputation.key, reputation.claim],
        set: { correct: value.correct, wrong: value.wrong, updatedAt: value.updatedAt },
      })
      .returning()
      .get();
    return fromRow(ReputationSchema, row);
  }

  /** Counts one more correct or wrong language claim. */
  record(
    { kind, key, claim }: Pick<Reputation, 'kind' | 'key' | 'claim'>,
    outcome: 'correct' | 'wrong',
  ): Reputation {
    const first = ReputationSchema.parse({
      kind,
      key,
      claim,
      correct: outcome === 'correct' ? 1 : 0,
      wrong: outcome === 'wrong' ? 1 : 0,
      updatedAt: this.context.now(),
    });
    const row = this.context.db
      .insert(reputation)
      .values(first)
      .onConflictDoUpdate({
        target: [reputation.kind, reputation.key, reputation.claim],
        set: {
          correct: sql`correct + ${first.correct}`,
          wrong: sql`wrong + ${first.wrong}`,
          updatedAt: first.updatedAt,
        },
      })
      .returning()
      .get();
    return fromRow(ReputationSchema, row);
  }
}
