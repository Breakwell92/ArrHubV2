import type { DownloadItemId, ImportResult } from '@arrhub/contracts';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';
import { downloadItems } from './downloads.js';

// The import of each finished download: held by the post-import hook, or its result.
export const importResults = sqliteTable('import_results', {
  downloadItemId: text('download_item_id')
    .$type<DownloadItemId>()
    .primaryKey()
    .notNull()
    .references(() => downloadItems.id, { onDelete: 'cascade' }),
  // Why the import waits. Absent once it has a result.
  heldReason: text('held_reason'),
  result: text('result', { mode: 'json' }).$type<ImportResult>(),
  updatedAt: dateTime('updated_at').notNull(),
});
