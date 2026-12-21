// Needs attention in memory, for tests.
import { randomUUID } from 'node:crypto';
import { AttentionItemSchema } from '@arrhub/contracts';
import type { AttentionItem, AttentionItemId, TitleId } from '@arrhub/contracts';
import type { AttentionChange, AttentionStore, NewAttention } from './list.js';

export class MemoryAttentionStore implements AttentionStore {
  readonly rows: AttentionItem[] = [];
  #tick = 0;

  constructor(private readonly now: () => string = () => new Date().toISOString()) {}

  create(input: NewAttention): AttentionItem {
    // A step forward each time, so newest first is well defined.
    const stamp = new Date(Date.parse(this.now()) + this.#tick++).toISOString();
    const row = AttentionItemSchema.parse({
      ...input,
      id: randomUUID(),
      resolved: false,
      createdAt: stamp,
      updatedAt: stamp,
    });
    this.rows.push(row);
    return row;
  }

  get(id: AttentionItemId): AttentionItem | undefined {
    return this.rows.find((row) => row.id === id);
  }

  update(id: AttentionItemId, patch: AttentionChange): AttentionItem | undefined {
    return this.#save(id, (current) => {
      const next: Record<string, unknown> = { ...current };
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) Reflect.deleteProperty(next, key);
        else if (value !== undefined) next[key] = value;
      }
      return next;
    });
  }

  resolve(id: AttentionItemId): AttentionItem | undefined {
    return this.#save(id, (current) => ({
      ...current,
      resolved: true,
      resolvedAt: current.resolvedAt ?? this.now(),
    }));
  }

  listOpen(titleId?: TitleId): AttentionItem[] {
    return this.rows
      .filter((row) => !row.resolved && (titleId === undefined || row.titleId === titleId))
      .toReversed();
  }

  listResolved(): AttentionItem[] {
    return this.rows.filter((row) => row.resolved).toReversed();
  }

  countOpen(): number {
    return this.rows.filter((row) => !row.resolved).length;
  }

  #save(id: AttentionItemId, change: (current: AttentionItem) => object) {
    const index = this.rows.findIndex((row) => row.id === id);
    const current = this.rows[index];
    if (!current) return undefined;
    const row = AttentionItemSchema.parse({ ...change(current), updatedAt: this.now() });
    this.rows[index] = row;
    return row;
  }
}
