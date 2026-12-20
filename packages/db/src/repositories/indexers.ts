import { IndexerHealthSchema, IndexerSchema } from '@arrhub/contracts';
import type { Indexer, IndexerHealth, IndexerId } from '@arrhub/contracts';
import { asc, eq, getColumns, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Context } from '../context.js';
import { indexerHealth, indexers } from '../schema/indexers.js';
import { applyPatch, fromRow, toRow } from './rows.js';
import type { Patch } from './rows.js';

type IndexerFields = Omit<Indexer, 'id' | 'hasApiKey' | 'createdAt' | 'updatedAt'>;
export type NewIndexer = IndexerFields & { apiKey?: string };

export class IndexerRepository {
  constructor(private readonly context: Context) {}

  create({ apiKey, ...input }: NewIndexer): Indexer {
    const now = this.context.now();
    const indexer = IndexerSchema.parse({
      ...input,
      id: this.context.newId(),
      hasApiKey: Boolean(apiKey),
      createdAt: now,
      updatedAt: now,
    });
    this.context.db
      .insert(indexers)
      .values({ ...toRow(indexers, indexer), apiKey: apiKey || null })
      .run();
    return indexer;
  }

  get(id: IndexerId): Indexer | undefined {
    return this.select(eq(indexers.id, id))[0];
  }

  /** In the order they are tried. */
  list(): Indexer[] {
    return this.select(undefined);
  }

  /** The stored secret. Never send it to a client or a log. */
  getApiKey(id: IndexerId): string | undefined {
    const row = this.context.db
      .select({ apiKey: indexers.apiKey })
      .from(indexers)
      .where(eq(indexers.id, id))
      .get();
    return row?.apiKey ?? undefined;
  }

  /** Keeps the API key unless the patch has one. Null clears it. */
  update(id: IndexerId, { apiKey, ...patch }: Patch<NewIndexer>): Indexer | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const next = IndexerSchema.parse({
      ...applyPatch(current, patch),
      hasApiKey: apiKey === undefined ? current.hasApiKey : Boolean(apiKey),
      updatedAt: this.context.now(),
    });
    this.context.db
      .update(indexers)
      .set({
        ...toRow(indexers, next, ['apiKey']),
        ...(apiKey !== undefined && { apiKey: apiKey || null }),
      })
      .where(eq(indexers.id, id))
      .run();
    return next;
  }

  /** Also deletes its health. Releases found through it stay. */
  delete(id: IndexerId): boolean {
    return this.context.db.delete(indexers).where(eq(indexers.id, id)).run().changes > 0;
  }

  /** Unknown until the first result is saved. */
  getHealth(id: IndexerId): IndexerHealth {
    const row = this.context.db
      .select()
      .from(indexerHealth)
      .where(eq(indexerHealth.indexerId, id))
      .get();
    return fromRow(
      IndexerHealthSchema,
      row ?? { indexerId: id, status: 'unknown', consecutiveFailures: 0 },
    );
  }

  saveHealth(health: IndexerHealth): void {
    const row = toRow(indexerHealth, IndexerHealthSchema.parse(health));
    this.context.db
      .insert(indexerHealth)
      .values(row)
      .onConflictDoUpdate({ target: indexerHealth.indexerId, set: row })
      .run();
  }

  private select(where: SQL | undefined): Indexer[] {
    const { apiKey, ...columns } = getColumns(indexers);
    return this.context.db
      .select({ ...columns, hasApiKey: sql<number>`${apiKey} is not null` })
      .from(indexers)
      .where(where)
      .orderBy(asc(indexers.priority), sql`name collate nocase`)
      .all()
      .map((row) => fromRow(IndexerSchema, { ...row, hasApiKey: Boolean(row.hasApiKey) }));
  }
}
