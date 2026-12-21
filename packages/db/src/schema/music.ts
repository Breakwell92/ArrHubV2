import type {
  AlbumType,
  EpisodeId,
  MusicArtistId,
  QualityProfileId,
  TitleId,
} from '@arrhub/contracts';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { dateTime } from './columns.js';
import { episodes, titles } from './media.js';
import { qualityProfiles } from './quality.js';

// Music beside the titles and episodes every media type shares: an album is a title, and its
// tracks are its episodes.

export const musicArtists = sqliteTable('music_artists', {
  id: text('id').$type<MusicArtistId>().primaryKey().notNull(),
  musicbrainzId: text('musicbrainz_id').notNull().unique(),
  name: text('name').notNull(),
  sortName: text('sort_name'),
  disambiguation: text('disambiguation'),
  type: text('type'),
  country: text('country'),
  beginYear: integer('begin_year'),
  endYear: integer('end_year'),
  monitored: integer('monitored', { mode: 'boolean' }).notNull(),
  albumTypes: text('album_types', { mode: 'json' }).$type<AlbumType[]>().notNull(),
  includeSecondary: integer('include_secondary', { mode: 'boolean' }).notNull(),
  // A profile that an artist still uses can't be deleted, as for titles.
  qualityProfileId: text('quality_profile_id')
    .$type<QualityProfileId>()
    .references(() => qualityProfiles.id, { onDelete: 'restrict' }),
  rootFolder: text('root_folder'),
  createdAt: dateTime('created_at').notNull(),
  updatedAt: dateTime('updated_at').notNull(),
});

export const musicAlbums = sqliteTable(
  'music_albums',
  {
    titleId: text('title_id')
      .$type<TitleId>()
      .primaryKey()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    // The album stays when its artist is removed on their own.
    artistId: text('artist_id')
      .$type<MusicArtistId>()
      .references(() => musicArtists.id, { onDelete: 'set null' }),
    artistCredit: text('artist_credit'),
    artistMusicbrainzIds: text('artist_musicbrainz_ids', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    primaryType: text('primary_type'),
    secondaryTypes: text('secondary_types', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    editionId: text('edition_id'),
  },
  (table) => [index('music_albums_artist_idx').on(table.artistId)],
);

export const musicTracks = sqliteTable(
  'music_tracks',
  {
    episodeId: text('episode_id')
      .$type<EpisodeId>()
      .primaryKey()
      .notNull()
      .references(() => episodes.id, { onDelete: 'cascade' }),
    titleId: text('title_id')
      .$type<TitleId>()
      .notNull()
      .references(() => titles.id, { onDelete: 'cascade' }),
    discNumber: integer('disc_number').notNull(),
    trackNumber: integer('track_number').notNull(),
    number: text('number'),
    lengthSeconds: integer('length_seconds'),
    recordingId: text('recording_id'),
    artistCredit: text('artist_credit'),
  },
  (table) => [index('music_tracks_title_idx').on(table.titleId)],
);
