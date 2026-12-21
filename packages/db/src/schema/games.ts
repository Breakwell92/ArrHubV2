import type { GamePlatform, IndexerId, TitleId } from '@arrhub/contracts';
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { indexers } from './indexers.js';
import { titles } from './media.js';

// The platforms a game is wanted on. Games only.
export const gamePlatforms = sqliteTable(
  'game_platforms',
  {
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    platform: text('platform').$type<GamePlatform>().notNull(),
    monitored: integer('monitored', { mode: 'boolean' }).notNull(),
    // Where it comes in the game's list, as the person ordered them.
    position: integer('position').notNull(),
  },
  (table) => [primaryKey({ name: 'game_platforms_pk', columns: [table.titleId, table.platform] })],
);

// An indexer's game categories whose platforms were changed in the settings. A category without a
// row keeps its definition's platforms.
export const gameCategoryPlatforms = sqliteTable(
  'game_category_platforms',
  {
    indexerId: text('indexer_id')
      .$type<IndexerId>()
      .notNull()
      .references(() => indexers.id, { onDelete: 'cascade' }),
    categoryId: integer('category_id').notNull(),
    platforms: text('platforms', { mode: 'json' }).$type<GamePlatform[]>().notNull(),
  },
  (table) => [
    primaryKey({
      name: 'game_category_platforms_pk',
      columns: [table.indexerId, table.categoryId],
    }),
  ],
);
