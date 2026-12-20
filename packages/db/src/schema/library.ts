import type {
  EpisodeId,
  GrabId,
  HistoryEventId,
  HistoryEventType,
  LanguageVerdict,
  MediaFileId,
  ReleaseId,
  TitleId,
} from '@arrhub/contracts';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';
import { grabs } from './downloads.js';
import { episodes, titles } from './media.js';
import { releases } from './releases.js';

export const mediaFiles = sqliteTable(
  'media_files',
  {
    id: text('id').$type<MediaFileId>().primaryKey().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    quality: text('quality'),
    releaseGroup: text('release_group'),
    releaseId: text('release_id')
      .$type<ReleaseId>()
      .references(() => releases.id, { onDelete: 'set null' }),
    verdict: text('verdict', { mode: 'json' }).$type<LanguageVerdict>(),
    addedAt: dateTime('added_at').notNull(),
  },
  (table) => [
    uniqueIndex('media_files_path_unique').on(table.path),
    index('media_files_title_idx').on(table.titleId),
    index('media_files_release_idx').on(table.releaseId),
  ],
);

export const mediaFileEpisodes = sqliteTable(
  'media_file_episodes',
  {
    mediaFileId: text('media_file_id')
      .$type<MediaFileId>()
      .notNull()
      .references(() => mediaFiles.id, { onDelete: 'cascade' }),
    episodeId: text('episode_id')
      .$type<EpisodeId>()
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ name: 'media_file_episodes_pk', columns: [table.mediaFileId, table.episodeId] }),
    index('media_file_episodes_episode_idx').on(table.episodeId),
  ],
);

export const historyEvents = sqliteTable(
  'history_events',
  {
    id: text('id').$type<HistoryEventId>().primaryKey().notNull(),
    type: text('type').$type<HistoryEventType>().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    releaseId: text('release_id')
      .$type<ReleaseId>()
      .references(() => releases.id, { onDelete: 'set null' }),
    grabId: text('grab_id')
      .$type<GrabId>()
      .references(() => grabs.id, { onDelete: 'set null' }),
    message: text('message').notNull(),
    createdAt: dateTime('created_at').notNull(),
  },
  (table) => [
    index('history_events_created_at_idx').on(table.createdAt),
    index('history_events_title_idx').on(table.titleId, table.createdAt),
    index('history_events_release_idx').on(table.releaseId),
    index('history_events_grab_idx').on(table.grabId),
  ],
);
