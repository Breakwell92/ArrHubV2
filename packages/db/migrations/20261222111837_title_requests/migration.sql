CREATE TABLE `title_requests` (
	`id` text PRIMARY KEY,
	`member_id` text NOT NULL,
	`media_type` text NOT NULL,
	`external_ids` text NOT NULL,
	`title` text NOT NULL,
	`year` integer,
	`poster_url` text,
	`status` text NOT NULL,
	`title_id` text,
	`created_at` text NOT NULL,
	`decided_at` text,
	CONSTRAINT `fk_title_requests_member_id_members_id_fk` FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_title_requests_title_id_titles_id_fk` FOREIGN KEY (`title_id`) REFERENCES `titles`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `title_requests_member_idx` ON `title_requests` (`member_id`);--> statement-breakpoint
CREATE INDEX `title_requests_title_idx` ON `title_requests` (`title_id`);