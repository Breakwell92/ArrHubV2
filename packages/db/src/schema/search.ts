import type {
  LanguageVerdict,
  PickedBy,
  ReleaseId,
  ReleasePickId,
  ShortlistEntry,
  ShortlistId,
  ShortlistRejected,
  TitleId,
} from '@arrhub/contracts';
import { index, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';
import { titles } from './media.js';
import { releases } from './releases.js';

export const shortlists = sqliteTable(
  'shortlists',
  {
    id: text('id').$type<ShortlistId>().primaryKey().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    entries: text('entries', { mode: 'json' }).$type<ShortlistEntry[]>().notNull(),
    rejected: text('rejected', { mode: 'json' }).$type<ShortlistRejected[]>().notNull(),
    createdAt: dateTime('created_at').notNull(),
  },
  (table) => [index('shortlists_title_idx').on(table.titleId)],
);

// Picks by rules, AI and user. The user's are the manual pick feedback.
export const releasePicks = sqliteTable(
  'release_picks',
  {
    id: text('id').$type<ReleasePickId>().primaryKey().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    releaseId: text('release_id')
      .$type<ReleaseId>()
      .notNull()
      .references(() => releases.id, { onDelete: 'restrict' }),
    shortlistId: text('shortlist_id')
      .$type<ShortlistId>()
      .references(() => shortlists.id, { onDelete: 'set null' }),
    reason: text('reason').notNull(),
    pickedBy: text('picked_by').$type<PickedBy>().notNull(),
    confidence: real('confidence'),
    verdict: text('verdict', { mode: 'json' }).$type<LanguageVerdict>(),
    createdAt: dateTime('created_at').notNull(),
  },
  (table) => [
    index('release_picks_title_idx').on(table.titleId),
    index('release_picks_release_idx').on(table.releaseId),
    index('release_picks_shortlist_idx').on(table.shortlistId),
    index('release_picks_picked_by_idx').on(table.pickedBy, table.createdAt),
  ],
);
