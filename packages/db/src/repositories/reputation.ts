import { ReputationSchema } from '@arrhub/contracts';
import type { Reputation } from '@arrhub/contracts';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Context } from '../context.js';
import { reputation } from '../schema/reputation.js';
import { fromRow } from './rows.js';

export class ReputationRepository {
  constructor(private readonly context: Context) {}

  /** Undefined until the first outcome is recorded. */
  get(kind: Reputation['kind'], key: string): Reputation | undefined {
    const row = this.context.db
      .select()
      .from(reputation)
      .where(and(eq(reputation.kind, kind), eq(reputation.key, key)))
      .get();
    return row && fromRow(ReputationSchema, row);
  }

  list(): Reputation[] {
    return this.context.db
      .select()
      .from(reputation)
      .orderBy(asc(reputation.kind), asc(reputation.key))
      .all()
      .map((row) => fromRow(ReputationSchema, row));
  }

  /** Counts one more correct or wrong language claim. */
  record(kind: Reputation['kind'], key: string, outcome: 'correct' | 'wrong'): Reputation {
    const first = ReputationSchema.parse({
      kind,
      key,
      correct: outcome === 'correct' ? 1 : 0,
      wrong: outcome === 'wrong' ? 1 : 0,
      updatedAt: this.context.now(),
    });
    const row = this.context.db
      .insert(reputation)
      .values(first)
      .onConflictDoUpdate({
        target: [reputation.kind, reputation.key],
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
