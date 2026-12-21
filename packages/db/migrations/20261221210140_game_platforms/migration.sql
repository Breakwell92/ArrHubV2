CREATE TABLE `game_category_platforms` (
	`indexer_id` text NOT NULL,
	`category_id` integer NOT NULL,
	`platforms` text NOT NULL,
	CONSTRAINT `game_category_platforms_pk` PRIMARY KEY(`indexer_id`, `category_id`),
	CONSTRAINT `fk_game_category_platforms_indexer_id_indexers_id_fk` FOREIGN KEY (`indexer_id`) REFERENCES `indexers`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `game_platforms` (
	`title_id` text NOT NULL,
	`platform` text NOT NULL,
	`monitored` integer NOT NULL,
	`position` integer NOT NULL,
	CONSTRAINT `game_platforms_pk` PRIMARY KEY(`title_id`, `platform`),
	CONSTRAINT `fk_game_platforms_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE CASCADE
);
