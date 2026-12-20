import type {
  AttentionItemId,
  AttentionKind,
  IndexerId,
  LanguageVerdict,
  ReleaseId,
  ShortlistEntry,
  ShortlistId,
  TitleId,
} from '@arrhub/contracts';
import { sql } from 'drizzle-orm';
import { index, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';
import { indexers } from './indexers.js';
import { titles } from './media.js';
import { releases } from './releases.js';
import { shortlists } from './search.js';

// Open while resolved_at is empty.
export const attentionItems = sqliteTable(
  'attention_items',
  {
    id: text('id').$type<AttentionItemId>().primaryKey().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .references(() => titles.id, { onDelete: 'cascade' }),
    indexerId: text('indexer_id')
      .$type<IndexerId>()
      .references(() => indexers.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<AttentionKind>().notNull(),
    releaseId: text('release_id')
      .$type<ReleaseId>()
      .references(() => releases.id, { onDelete: 'set null' }),
    shortlistId: text('shortlist_id')
      .$type<ShortlistId>()
      .references(() => shortlists.id, { onDelete: 'set null' }),
    message: text('message').notNull(),
    confidence: real('confidence'),
    verdict: text('verdict', { mode: 'json' }).$type<LanguageVerdict>(),
    offers: text('offers', { mode: 'json' }).$type<ShortlistEntry[]>().notNull(),
    resolvedAt: dateTime('resolved_at'),
    createdAt: dateTime('created_at').notNull(),
    updatedAt: dateTime('updated_at').notNull(),
  },
  (table) => [
    index('attention_items_open_idx')
      .on(table.createdAt)
      .where(sql`resolved_at is null`),
    index('attention_items_title_idx').on(table.titleId),
    index('attention_items_indexer_idx').on(table.indexerId),
    index('attention_items_release_idx').on(table.releaseId),
    index('attention_items_shortlist_idx').on(table.shortlistId),
  ],
);
