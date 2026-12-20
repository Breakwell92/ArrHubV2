ALTER TABLE `indexer_health` ADD `response_ms` integer;--> statement-breakpoint
ALTER TABLE `titles` ADD `alternative_titles` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `titles` ADD `poster_url` text;--> statement-breakpoint
ALTER TABLE `titles` ADD `backdrop_url` text;--> statement-breakpoint
ALTER TABLE `titles` ADD `wait_for_match` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `releases` ADD `categories` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `releases` ADD `attributes` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `ai_endpoints` ADD `protocol` text DEFAULT 'openai' NOT NULL;--> statement-breakpoint
ALTER TABLE `download_client` ADD `categories` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_attention_items` (
	`id` text PRIMARY KEY,
	`title_id` text,
	`indexer_id` text,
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
	CONSTRAINT `fk_attention_items_indexer_id_indexers_id_fk` FOREIGN KEY (`indexer_id`) REFERENCES `indexers`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_attention_items_release_id_releases_id_fk` FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_attention_items_shortlist_id_shortlists_id_fk` FOREIGN KEY (`shortlist_id`) REFERENCES `shortlists`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
INSERT INTO `__new_attention_items`(`id`, `title_id`, `kind`, `release_id`, `shortlist_id`, `message`, `confidence`, `verdict`, `offers`, `resolved_at`, `created_at`, `updated_at`) SELECT `id`, `title_id`, `kind`, `release_id`, `shortlist_id`, `message`, `confidence`, `verdict`, `offers`, `resolved_at`, `created_at`, `updated_at` FROM `attention_items`;--> statement-breakpoint
DROP TABLE `attention_items`;--> statement-breakpoint
ALTER TABLE `__new_attention_items` RENAME TO `attention_items`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_reputation` (
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`claim` text NOT NULL,
	`correct` real NOT NULL,
	`wrong` real NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `reputation_pk` PRIMARY KEY(`kind`, `key`, `claim`)
);
--> statement-breakpoint
INSERT INTO `__new_reputation`(`kind`, `key`, `claim`, `correct`, `wrong`, `updated_at`) SELECT `kind`, `key`, 'unknown', `correct`, `wrong`, `updated_at` FROM `reputation`;--> statement-breakpoint
DROP TABLE `reputation`;--> statement-breakpoint
ALTER TABLE `__new_reputation` RENAME TO `reputation`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `attention_items_open_idx` ON `attention_items` (`created_at`) WHERE resolved_at is null;--> statement-breakpoint
CREATE INDEX `attention_items_title_idx` ON `attention_items` (`title_id`);--> statement-breakpoint
CREATE INDEX `attention_items_indexer_idx` ON `attention_items` (`indexer_id`);--> statement-breakpoint
CREATE INDEX `attention_items_release_idx` ON `attention_items` (`release_id`);--> statement-breakpoint
CREATE INDEX `attention_items_shortlist_idx` ON `attention_items` (`shortlist_id`);