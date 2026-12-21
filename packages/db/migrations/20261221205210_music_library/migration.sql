CREATE TABLE `music_albums` (
	`title_id` text PRIMARY KEY,
	`artist_id` text,
	`artist_credit` text,
	`artist_musicbrainz_ids` text DEFAULT '[]' NOT NULL,
	`primary_type` text,
	`secondary_types` text DEFAULT '[]' NOT NULL,
	`edition_id` text,
	CONSTRAINT `fk_music_albums_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_music_albums_artist_id_music_artists_id_fk` FOREIGN KEY (`artist_id`) REFERENCES `music_artists`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `music_artists` (
	`id` text PRIMARY KEY,
	`musicbrainz_id` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`sort_name` text,
	`disambiguation` text,
	`type` text,
	`country` text,
	`begin_year` integer,
	`end_year` integer,
	`monitored` integer NOT NULL,
	`album_types` text NOT NULL,
	`include_secondary` integer NOT NULL,
	`quality_profile_id` text,
	`root_folder` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_music_artists_quality_profile_id_quality_profiles_id_fk` FOREIGN KEY (`quality_profile_id`) REFERENCES `quality_profiles`(`id`) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE `music_tracks` (
	`episode_id` text PRIMARY KEY,
	`title_id` text NOT NULL,
	`disc_number` integer NOT NULL,
	`track_number` integer NOT NULL,
	`number` text,
	`length_seconds` integer,
	`recording_id` text,
	`artist_credit` text,
	CONSTRAINT `fk_music_tracks_episode_id_episodes_id_fk` FOREIGN KEY (`episode_id`) REFERENCES `episodes`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_music_tracks_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `music_albums_artist_idx` ON `music_albums` (`artist_id`);--> statement-breakpoint
CREATE INDEX `music_tracks_title_idx` ON `music_tracks` (`title_id`);