import type {
  ExternalIds,
  MediaType,
  MemberId,
  RequestStatus,
  TitleId,
  TitleRequestId,
} from '@arrhub/contracts';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { members } from './access.js';
import { dateTime } from './columns.js';
import { titles } from './media.js';

/** Titles members asked for. */
export const titleRequests = sqliteTable(
  'title_requests',
  {
    id: text('id').$type<TitleRequestId>().primaryKey().notNull(),
    memberId: text('member_id')
      .$type<MemberId>()
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    mediaType: text('media_type').$type<MediaType>().notNull(),
    externalIds: text('external_ids', { mode: 'json' }).$type<ExternalIds>().notNull(),
    title: text('title').notNull(),
    year: integer('year'),
    posterUrl: text('poster_url'),
    status: text('status').$type<RequestStatus>().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .references(() => titles.id, { onDelete: 'set null' }),
    createdAt: dateTime('created_at').notNull(),
    decidedAt: dateTime('decided_at'),
  },
  (table) => [
    index('title_requests_member_idx').on(table.memberId),
    index('title_requests_title_idx').on(table.titleId),
  ],
);
