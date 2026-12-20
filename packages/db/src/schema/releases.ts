import type {
  IndexerId,
  LanguageVerdict,
  ParsedRelease,
  Release,
  ReleaseId,
  SeasonId,
  TitleId,
} from '@arrhub/contracts';
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { dateTime, hexHash } from './columns.js';
import { seasons, titles } from './media.js';

export const releases = sqliteTable(
  'releases',
  {
    id: text('id').$type<ReleaseId>().primaryKey().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .references(() => titles.id, { onDelete: 'set null' }),
    seasonId: text('season_id')
      .$type<SeasonId>()
      .references(() => seasons.id, { onDelete: 'set null' }),
    parsed: text('parsed', { mode: 'json' }).$type<ParsedRelease>().notNull(),
    releaseName: text('release_name').notNull(),
    // Deliberately no foreign key: a release and its grabs outlive the indexer they came from.
    indexerId: text('indexer_id').$type<IndexerId>().notNull(),
    downloadUrl: text('download_url').notNull(),
    detailsUrl: text('details_url'),
    infoHash: hexHash('info_hash'),
    sizeBytes: integer('size_bytes').notNull(),
    seeders: integer('seeders'),
    leechers: integer('leechers'),
    publishDate: dateTime('publish_date'),
    guid: text('guid'),
    categories: text('categories', { mode: 'json' }).$type<number[]>().notNull().default([]),
    attributes: text('attributes', { mode: 'json' })
      .$type<Release['attributes']>()
      .notNull()
      .default({}),
    // The language engine's cached answer. Seeing the release again keeps it.
    verdict: text('verdict', { mode: 'json' }).$type<LanguageVerdict>(),
    createdAt: dateTime('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('releases_info_hash_unique').on(table.infoHash),
    index('releases_guid_idx').on(table.indexerId, table.guid),
    index('releases_download_url_idx')
      .on(table.indexerId, table.downloadUrl)
      .where(sql`guid is null`),
    index('releases_title_idx').on(table.titleId),
    index('releases_season_idx').on(table.seasonId),
  ],
);
