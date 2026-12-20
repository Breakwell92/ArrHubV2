import { ImportResultSchema } from '@arrhub/contracts';
import type { DownloadItemId, ImportResult, IsoDateTime } from '@arrhub/contracts';
import { eq } from 'drizzle-orm';
import type { Context } from '../context.js';
import { importResults } from '../schema/imports.js';

/** Where the import of a download stands: held, or ended with a result. */
export type ImportRecord =
  | { downloadItemId: DownloadItemId; heldReason: string; updatedAt: IsoDateTime }
  | { downloadItemId: DownloadItemId; result: ImportResult; updatedAt: IsoDateTime };

/** One record for each download, replaced by each attempt. */
export class ImportRepository {
  constructor(private readonly context: Context) {}

  get(downloadItemId: DownloadItemId): ImportRecord | undefined {
    const row = this.context.db
      .select()
      .from(importResults)
      .where(eq(importResults.downloadItemId, downloadItemId))
      .get();
    if (!row) return undefined;
    const { heldReason, result, updatedAt } = row;
    if (result) return { downloadItemId, result: ImportResultSchema.parse(result), updatedAt };
    return { downloadItemId, heldReason: heldReason ?? 'The import is waiting', updatedAt };
  }

  hold(downloadItemId: DownloadItemId, reason: string): void {
    this.#save({ downloadItemId, heldReason: reason, result: null });
  }

  finish(result: ImportResult): void {
    const parsed = ImportResultSchema.parse(result);
    this.#save({ downloadItemId: parsed.downloadItemId, heldReason: null, result: parsed });
  }

  delete(downloadItemId: DownloadItemId): boolean {
    return (
      this.context.db
        .delete(importResults)
        .where(eq(importResults.downloadItemId, downloadItemId))
        .run().changes > 0
    );
  }

  #save(row: Omit<typeof importResults.$inferInsert, 'updatedAt'>): void {
    const values = { ...row, updatedAt: this.context.now() };
    this.context.db
      .insert(importResults)
      .values(values)
      .onConflictDoUpdate({ target: importResults.downloadItemId, set: values })
      .run();
  }
}
