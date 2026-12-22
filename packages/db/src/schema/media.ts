import type {
  EpisodeId,
  ExternalIds,
  LanguageCode,
  LanguagePreference,
  MediaType,
  QualityProfileId,
  SeasonId,
  TitleFormat,
  TitleId,
} from '@arrhub/contracts';
import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';
import { qualityProfiles } from './quality.js';

export const titles = sqliteTable(
  'titles',
  {
    id: text('id').$type<TitleId>().primaryKey().notNull(),
    mediaType: text('media_type').$type<MediaType>().notNull(),
    format: text('format').$type<TitleFormat>(),
    title: text('title').notNull(),
    sortTitle: text('sort_title'),
    originalTitle: text('original_title'),
    year: integer('year'),
    releaseDate: text('release_date'),
    runtimeMinutes: integer('runtime_minutes'),
    originalLanguage: text('original_language').$type<LanguageCode>(),
    alternativeTitles: text('alternative_titles', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    overview: text('overview'),
    posterUrl: text('poster_url'),
    backdropUrl: text('backdrop_url'),
    monitored: integer('monitored', { mode: 'boolean' }).notNull(),
    waitForMatch: integer('wait_for_match', { mode: 'boolean' }).notNull().default(false),
    rootFolder: text('root_folder'),
    // The title's own folder, which new downloads go in. See `Title.folder`.
    folder: text('folder'),
    // A profile that titles still use can't be deleted.
    qualityProfileId: text('quality_profile_id')
      .$type<QualityProfileId>()
      .references(() => qualityProfiles.id, { onDelete: 'restrict' }),
    languagePreference: text('language_preference').$type<LanguagePreference>(),
    createdAt: dateTime('created_at').notNull(),
    updatedAt: dateTime('updated_at').notNull(),
  },
  (table) => [
    index('titles_media_type_monitored_idx').on(table.mediaType, table.monitored),
    index('titles_quality_profile_idx').on(table.qualityProfileId),
    // What external_ids points at, to keep its copy of the media type right.
    uniqueIndex('titles_id_media_type_unique').on(table.id, table.mediaType),
  ],
);

export const externalIds = sqliteTable(
  'external_ids',
  {
    titleId: text('title_id').$type<TitleId>().notNull(),
    mediaType: text('media_type').$type<MediaType>().notNull(),
    provider: text('provider').$type<keyof ExternalIds>().notNull(),
    value: text('value').notNull(),
  },
  (table) => [
    primaryKey({ name: 'external_ids_pk', columns: [table.titleId, table.provider] }),
    foreignKey({
      name: 'external_ids_title_fk',
      columns: [table.titleId, table.mediaType],
      foreignColumns: [titles.id, titles.mediaType],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    index('external_ids_lookup_idx').on(table.provider, table.mediaType, table.value),
    // TMDB numbers films and series separately, so an id is unique only within a media type.
    // AniList splits into several entries what the other providers list as one anime, so for
    // anime only the AniList id is unique.
    uniqueIndex('external_ids_unique')
      .on(table.provider, table.mediaType, table.value)
      .where(sql`media_type <> 'anime' or provider = 'anilist'`),
  ],
);

export const seasons = sqliteTable(
  'seasons',
  {
    id: text('id').$type<SeasonId>().primaryKey().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    seasonNumber: integer('season_number').notNull(),
    name: text('name'),
    airDate: text('air_date'),
    overview: text('overview'),
    monitored: integer('monitored', { mode: 'boolean' }).notNull(),
    episodeCount: integer('episode_count').notNull(),
    createdAt: dateTime('created_at').notNull(),
    updatedAt: dateTime('updated_at').notNull(),
  },
  (table) => [uniqueIndex('seasons_number_unique').on(table.titleId, table.seasonNumber)],
);

// An episode's seasonId is found through its season number, so the two can't disagree.
export const episodes = sqliteTable(
  'episodes',
  {
    id: text('id').$type<EpisodeId>().primaryKey().notNull(),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    seasonNumber: integer('season_number').notNull(),
    episodeNumber: integer('episode_number').notNull(),
    absoluteNumber: integer('absolute_number'),
    title: text('title'),
    airDate: text('air_date'),
    overview: text('overview'),
    monitored: integer('monitored', { mode: 'boolean' }).notNull(),
    runtimeMinutes: integer('runtime_minutes'),
    createdAt: dateTime('created_at').notNull(),
    updatedAt: dateTime('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('episodes_number_unique').on(
      table.titleId,
      table.seasonNumber,
      table.episodeNumber,
    ),
    index('episodes_air_date_idx').on(table.airDate),
  ],
);
