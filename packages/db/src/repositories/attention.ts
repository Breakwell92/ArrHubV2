import { AttentionItemSchema } from '@arrhub/contracts';
import type { AttentionItem, AttentionItemId, TitleId } from '@arrhub/contracts';
import { and, count, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Context } from '../context.js';
import { attentionItems } from '../schema/attention.js';
import { applyPatch, filters, fromRow, toRow } from './rows.js';
import type { Patch } from './rows.js';

export type NewAttentionItem = Omit<
  AttentionItem,
  'id' | 'resolved' | 'resolvedAt' | 'createdAt' | 'updatedAt'
>;

export class AttentionRepository {
  constructor(private readonly context: Context) {}

  create(input: NewAttentionItem): AttentionItem {
    const now = this.context.now();
    const item = AttentionItemSchema.parse({
      ...input,
      id: this.context.newId(),
      resolved: false,
      createdAt: now,
      updatedAt: now,
    });
    this.context.db.insert(attentionItems).values(toRow(attentionItems, item)).run();
    return item;
  }

  get(id: AttentionItemId): AttentionItem | undefined {
    return this.select(eq(attentionItems.id, id))[0];
  }

  /** Newest first. */
  listOpen(titleId?: TitleId): AttentionItem[] {
    return this.select(
      and(
        isNull(attentionItems.resolvedAt),
        ...filters(titleId !== undefined && eq(attentionItems.titleId, titleId)),
      ),
    );
  }

  /** Newest first. */
  listResolved(): AttentionItem[] {
    return this.select(isNotNull(attentionItems.resolvedAt));
  }

  countOpen(): number {
    const row = this.context.db
      .select({ open: count() })
      .from(attentionItems)
      .where(isNull(attentionItems.resolvedAt))
      .get();
    return row?.open ?? 0;
  }

  update(id: AttentionItemId, patch: Patch<NewAttentionItem>): AttentionItem | undefined {
    return this.save(id, (current) => applyPatch(current, patch));
  }

  /** Resolving an item twice keeps the first date. */
  resolve(id: AttentionItemId): AttentionItem | undefined {
    return this.save(id, (current) => ({
      ...current,
      resolved: true,
      resolvedAt: current.resolvedAt ?? this.context.now(),
    }));
  }

  private save(
    id: AttentionItemId,
    change: (current: AttentionItem) => object,
  ): AttentionItem | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const next = AttentionItemSchema.parse({ ...change(current), updatedAt: this.context.now() });
    this.context.db
      .update(attentionItems)
      .set(toRow(attentionItems, next))
      .where(eq(attentionItems.id, id))
      .run();
    return next;
  }

  private select(where: SQL | undefined): AttentionItem[] {
    return this.context.db
      .select()
      .from(attentionItems)
      .where(where)
      .orderBy(desc(attentionItems.createdAt), sql`rowid desc`)
      .all()
      .map((row) => fromRow(AttentionItemSchema, { ...row, resolved: row.resolvedAt !== null }));
  }
}
