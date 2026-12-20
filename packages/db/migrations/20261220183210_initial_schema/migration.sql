CREATE TABLE `device_tokens` (
	`id` text PRIMARY KEY,
	`device_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text,
	`last_used_at` text,
	`revoked_at` text,
	CONSTRAINT `fk_device_tokens_device_id_devices_id_fk` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`platform` text,
	`last_seen_at` text,
	`revoked` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `attention_items` (
	`id` text PRIMARY KEY,
	`title_id` text NOT NULL,
	`kind` text NOT NULL,
	`release_id` text,
	`shortlist_id` text,
	`message` text NOT NULL,
	`confidence` real,
	`verdict` text,
	`offers` text NOT NULL,
	`resolved_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_attention_items_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_attention_items_release_id_releases_id_fk` FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_attention_items_shortlist_id_shortlists_id_fk` FOREIGN KEY (`shortlist_id`) REFERENCES `shortlists`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `blocklist` (
	`id` text PRIMARY KEY,
	`release_id` text,
	`release_name` text NOT NULL,
	`title_id` text,
	`info_hash` text,
	`indexer_id` text,
	`reason` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_blocklist_release_id_releases_id_fk` FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_blocklist_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `download_items` (
	`id` text PRIMARY KEY,
	`grab_id` text NOT NULL,
	`title_id` text NOT NULL,
	`release_id` text NOT NULL,
	`info_hash` text NOT NULL,
	`torrent_name` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`downloaded_bytes` integer NOT NULL,
	`progress` real NOT NULL,
	`seeders` integer,
	`leechers` integer,
	`status` text NOT NULL,
	`download_path` text,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_download_items_grab_id_grabs_id_fk` FOREIGN KEY (`grab_id`) REFERENCES `grabs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_download_items_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_download_items_release_id_releases_id_fk` FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE `grabs` (
	`id` text PRIMARY KEY,
	`title_id` text NOT NULL,
	`release_id` text NOT NULL,
	`release_pick_id` text,
	`torrent_url` text,
	`magnet_uri` text,
	`info_hash` text,
	`status` text NOT NULL,
	`error` text,
	`verdict` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_grabs_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_grabs_release_id_releases_id_fk` FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_grabs_release_pick_id_release_picks_id_fk` FOREIGN KEY (`release_pick_id`) REFERENCES `release_picks`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `indexer_health` (
	`indexer_id` text PRIMARY KEY,
	`status` text NOT NULL,
	`consecutive_failures` integer NOT NULL,
	`last_success_at` text,
	`last_failure_at` text,
	`last_error` text,
	CONSTRAINT `fk_indexer_health_indexer_id_indexers_id_fk` FOREIGN KEY (`indexer_id`) REFERENCES `indexers`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `indexers` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`definition_id` text,
	`base_url` text NOT NULL,
	`api_key` text,
	`enabled` integer NOT NULL,
	`priority` integer NOT NULL,
	`min_seeders` integer NOT NULL,
	`use_flaresolverr` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `history_events` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`title_id` text NOT NULL,
	`release_id` text,
	`grab_id` text,
	`message` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_history_events_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_history_events_release_id_releases_id_fk` FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_history_events_grab_id_grabs_id_fk` FOREIGN KEY (`grab_id`) REFERENCES `grabs`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `media_file_episodes` (
	`media_file_id` text NOT NULL,
	`episode_id` text NOT NULL,
	CONSTRAINT `media_file_episodes_pk` PRIMARY KEY(`media_file_id`, `episode_id`),
	CONSTRAINT `fk_media_file_episodes_media_file_id_media_files_id_fk` FOREIGN KEY (`media_file_id`) REFERENCES `media_files`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_media_file_episodes_episode_id_episodes_id_fk` FOREIGN KEY (`episode_id`) REFERENCES `episodes`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `media_files` (
	`id` text PRIMARY KEY,
	`title_id` text NOT NULL,
	`path` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`quality` text,
	`release_group` text,
	`release_id` text,
	`verdict` text,
	`added_at` text NOT NULL,
	CONSTRAINT `fk_media_files_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_media_files_release_id_releases_id_fk` FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `episodes` (
	`id` text PRIMARY KEY,
	`title_id` text NOT NULL,
	`season_number` integer NOT NULL,
	`episode_number` integer NOT NULL,
	`absolute_number` integer,
	`title` text,
	`air_date` text,
	`overview` text,
	`monitored` integer NOT NULL,
	`runtime_minutes` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_episodes_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `external_ids` (
	`title_id` text NOT NULL,
	`media_type` text NOT NULL,
	`provider` text NOT NULL,
	`value` text NOT NULL,
	CONSTRAINT `external_ids_pk` PRIMARY KEY(`title_id`, `provider`),
	CONSTRAINT `external_ids_title_fk` FOREIGN KEY (`title_id`,`media_type`) REFERENCES `titles`(`id`,`media_type`) ON UPDATE CASCADE ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `seasons` (
	`id` text PRIMARY KEY,
	`title_id` text NOT NULL,
	`season_number` integer NOT NULL,
	`name` text,
	`air_date` text,
	`overview` text,
	`monitored` integer NOT NULL,
	`episode_count` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_seasons_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `titles` (
	`id` text PRIMARY KEY,
	`media_type` text NOT NULL,
	`title` text NOT NULL,
	`sort_title` text,
	`original_title` text,
	`year` integer,
	`release_date` text,
	`runtime_minutes` integer,
	`original_language` text,
	`overview` text,
	`monitored` integer NOT NULL,
	`root_folder` text,
	`quality_profile_id` text,
	`language_preference` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_titles_quality_profile_id_quality_profiles_id_fk` FOREIGN KEY (`quality_profile_id`) REFERENCES `quality_profiles`(`id`) ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE TABLE `quality_profiles` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`allowed_qualities` text NOT NULL,
	`preferred_qualities` text,
	`size_limits` text NOT NULL,
	`upgrade_until_quality` text,
	`allow_upgrades` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `releases` (
	`id` text PRIMARY KEY,
	`title_id` text,
	`season_id` text,
	`parsed` text NOT NULL,
	`release_name` text NOT NULL,
	`indexer_id` text NOT NULL,
	`download_url` text NOT NULL,
	`details_url` text,
	`info_hash` text,
	`size_bytes` integer NOT NULL,
	`seeders` integer,
	`leechers` integer,
	`publish_date` text,
	`guid` text,
	`verdict` text,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_releases_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_releases_season_id_seasons_id_fk` FOREIGN KEY (`season_id`) REFERENCES `seasons`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `reputation` (
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`correct` integer NOT NULL,
	`wrong` integer NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `reputation_pk` PRIMARY KEY(`kind`, `key`)
);
--> statement-breakpoint
CREATE TABLE `release_picks` (
	`id` text PRIMARY KEY,
	`title_id` text NOT NULL,
	`release_id` text NOT NULL,
	`shortlist_id` text,
	`reason` text NOT NULL,
	`picked_by` text NOT NULL,
	`confidence` real,
	`verdict` text,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_release_picks_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_release_picks_release_id_releases_id_fk` FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_release_picks_shortlist_id_shortlists_id_fk` FOREIGN KEY (`shortlist_id`) REFERENCES `shortlists`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `shortlists` (
	`id` text PRIMARY KEY,
	`title_id` text NOT NULL,
	`entries` text NOT NULL,
	`rejected` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_shortlists_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `ai_endpoints` (
	`slot` text PRIMARY KEY,
	`base_url` text NOT NULL,
	`model` text NOT NULL,
	`api_key` text
);
--> statement-breakpoint
CREATE TABLE `download_client` (
	`id` integer PRIMARY KEY,
	`base_url` text NOT NULL,
	`username` text,
	`password` text,
	`vpn_interface` text,
	CONSTRAINT "download_client_single_row" CHECK(id = 1)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `device_tokens_hash_unique` ON `device_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `device_tokens_device_idx` ON `device_tokens` (`device_id`);--> statement-breakpoint
CREATE INDEX `attention_items_open_idx` ON `attention_items` (`created_at`) WHERE resolved_at is null;--> statement-breakpoint
CREATE INDEX `attention_items_title_idx` ON `attention_items` (`title_id`);--> statement-breakpoint
CREATE INDEX `attention_items_release_idx` ON `attention_items` (`release_id`);--> statement-breakpoint
CREATE INDEX `attention_items_shortlist_idx` ON `attention_items` (`shortlist_id`);--> statement-breakpoint
CREATE INDEX `blocklist_info_hash_idx` ON `blocklist` (`info_hash`);--> statement-breakpoint
CREATE INDEX `blocklist_release_name_idx` ON `blocklist` (`release_name`);--> statement-breakpoint
CREATE INDEX `blocklist_release_idx` ON `blocklist` (`release_id`);--> statement-breakpoint
CREATE INDEX `blocklist_title_idx` ON `blocklist` (`title_id`);--> statement-breakpoint
CREATE INDEX `download_items_status_idx` ON `download_items` (`status`);--> statement-breakpoint
CREATE INDEX `download_items_info_hash_idx` ON `download_items` (`info_hash`);--> statement-breakpoint
CREATE INDEX `download_items_grab_idx` ON `download_items` (`grab_id`);--> statement-breakpoint
CREATE INDEX `download_items_title_idx` ON `download_items` (`title_id`);--> statement-breakpoint
CREATE INDEX `download_items_release_idx` ON `download_items` (`release_id`);--> statement-breakpoint
CREATE INDEX `grabs_title_idx` ON `grabs` (`title_id`);--> statement-breakpoint
CREATE INDEX `grabs_release_idx` ON `grabs` (`release_id`);--> statement-breakpoint
CREATE INDEX `grabs_release_pick_idx` ON `grabs` (`release_pick_id`);--> statement-breakpoint
CREATE INDEX `grabs_status_idx` ON `grabs` (`status`);--> statement-breakpoint
CREATE INDEX `history_events_created_at_idx` ON `history_events` (`created_at`);--> statement-breakpoint
CREATE INDEX `history_events_title_idx` ON `history_events` (`title_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `history_events_release_idx` ON `history_events` (`release_id`);--> statement-breakpoint
CREATE INDEX `history_events_grab_idx` ON `history_events` (`grab_id`);--> statement-breakpoint
CREATE INDEX `media_file_episodes_episode_idx` ON `media_file_episodes` (`episode_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `media_files_path_unique` ON `media_files` (`path`);--> statement-breakpoint
CREATE INDEX `media_files_title_idx` ON `media_files` (`title_id`);--> statement-breakpoint
CREATE INDEX `media_files_release_idx` ON `media_files` (`release_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `episodes_number_unique` ON `episodes` (`title_id`,`season_number`,`episode_number`);--> statement-breakpoint
CREATE INDEX `episodes_air_date_idx` ON `episodes` (`air_date`);--> statement-breakpoint
CREATE INDEX `external_ids_lookup_idx` ON `external_ids` (`provider`,`media_type`,`value`);--> statement-breakpoint
CREATE UNIQUE INDEX `external_ids_unique` ON `external_ids` (`provider`,`media_type`,`value`) WHERE media_type <> 'anime' or provider = 'anilist';--> statement-breakpoint
CREATE UNIQUE INDEX `seasons_number_unique` ON `seasons` (`title_id`,`season_number`);--> statement-breakpoint
CREATE INDEX `titles_media_type_monitored_idx` ON `titles` (`media_type`,`monitored`);--> statement-breakpoint
CREATE INDEX `titles_quality_profile_idx` ON `titles` (`quality_profile_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `titles_id_media_type_unique` ON `titles` (`id`,`media_type`);--> statement-breakpoint
CREATE UNIQUE INDEX `releases_info_hash_unique` ON `releases` (`info_hash`);--> statement-breakpoint
CREATE INDEX `releases_guid_idx` ON `releases` (`indexer_id`,`guid`);--> statement-breakpoint
CREATE INDEX `releases_download_url_idx` ON `releases` (`indexer_id`,`download_url`) WHERE guid is null;--> statement-breakpoint
CREATE INDEX `releases_title_idx` ON `releases` (`title_id`);--> statement-breakpoint
CREATE INDEX `releases_season_idx` ON `releases` (`season_id`);--> statement-breakpoint
CREATE INDEX `release_picks_title_idx` ON `release_picks` (`title_id`);--> statement-breakpoint
CREATE INDEX `release_picks_release_idx` ON `release_picks` (`release_id`);--> statement-breakpoint
CREATE INDEX `release_picks_shortlist_idx` ON `release_picks` (`shortlist_id`);--> statement-breakpoint
CREATE INDEX `release_picks_picked_by_idx` ON `release_picks` (`picked_by`,`created_at`);--> statement-breakpoint
CREATE INDEX `shortlists_title_idx` ON `shortlists` (`title_id`);