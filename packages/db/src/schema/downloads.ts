import type {
  BlocklistEntryId,
  BlocklistReason,
  DownloadItemId,
  DownloadItemStatus,
  GrabId,
  GrabStatus,
  IndexerId,
  LanguageVerdict,
  ReleaseId,
  ReleasePickId,
  TitleId,
} from '@arrhub/contracts';
import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime, hexHash } from './columns.js';
import { titles } from './media.js';
import { releases } from './releases.js';
import { releasePicks } from './search.js';

export const grabs = sqliteTable(
  'grabs',
  {
    id: text('id').$type<GrabId>().primaryKey().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    releaseId: text('release_id')
      .$type<ReleaseId>()
      .notNull()
      .references(() => releases.id, { onDelete: 'restrict' }),
    releasePickId: text('release_pick_id')
      .$type<ReleasePickId>()
      .references(() => releasePicks.id, { onDelete: 'set null' }),
    torrentUrl: text('torrent_url'),
    magnetUri: text('magnet_uri'),
    infoHash: hexHash('info_hash'),
    status: text('status').$type<GrabStatus>().notNull(),
    error: text('error'),
    verdict: text('verdict', { mode: 'json' }).$type<LanguageVerdict>(),
    createdAt: dateTime('created_at').notNull(),
    updatedAt: dateTime('updated_at').notNull(),
  },
  (table) => [
    index('grabs_title_idx').on(table.titleId),
    index('grabs_release_idx').on(table.releaseId),
    index('grabs_release_pick_idx').on(table.releasePickId),
    index('grabs_status_idx').on(table.status),
  ],
);

export const downloadItems = sqliteTable(
  'download_items',
  {
    id: text('id').$type<DownloadItemId>().primaryKey().notNull(),
    grabId: text('grab_id')
      .$type<GrabId>()
      .notNull()
      .references(() => grabs.id, { onDelete: 'cascade' }),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    releaseId: text('release_id')
      .$type<ReleaseId>()
      .notNull()
      .references(() => releases.id, { onDelete: 'restrict' }),
    infoHash: hexHash('info_hash').notNull(),
    torrentName: text('torrent_name').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    downloadedBytes: integer('downloaded_bytes').notNull(),
    progress: real('progress').notNull(),
    seeders: integer('seeders'),
    leechers: integer('leechers'),
    status: text('status').$type<DownloadItemStatus>().notNull(),
    downloadPath: text('download_path'),
    error: text('error'),
    createdAt: dateTime('created_at').notNull(),
    updatedAt: dateTime('updated_at').notNull(),
  },
  (table) => [
    index('download_items_status_idx').on(table.status),
    index('download_items_info_hash_idx').on(table.infoHash),
    index('download_items_grab_idx').on(table.grabId),
    index('download_items_title_idx').on(table.titleId),
    index('download_items_release_idx').on(table.releaseId),
  ],
);

// Outlives the title, release and indexer it names.
export const blocklist = sqliteTable(
  'blocklist',
  {
    id: text('id').$type<BlocklistEntryId>().primaryKey().notNull(),
    releaseId: text('release_id')
      .$type<ReleaseId>()
      .references(() => releases.id, { onDelete: 'set null' }),
    releaseName: text('release_name').notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .references(() => titles.id, { onDelete: 'set null' }),
    // Copied from the release when it is blocked: the release later moves to whichever indexer
    // offers it next.
    infoHash: hexHash('info_hash'),
    indexerId: text('indexer_id').$type<IndexerId>(),
    reason: text('reason').$type<BlocklistReason>().notNull(),
    note: text('note'),
    createdAt: dateTime('created_at').notNull(),
  },
  (table) => [
    index('blocklist_info_hash_idx').on(table.infoHash),
    index('blocklist_release_name_idx').on(table.releaseName),
    index('blocklist_release_idx').on(table.releaseId),
    index('blocklist_title_idx').on(table.titleId),
  ],
);
