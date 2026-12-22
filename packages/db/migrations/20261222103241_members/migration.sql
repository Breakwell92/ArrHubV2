CREATE TABLE `invites` (
	`member_id` text PRIMARY KEY,
	`secret_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_invites_member_id_members_id_fk` FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`role` text NOT NULL,
	`can_download` integer NOT NULL,
	`password_hash` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `devices` ADD `member_id` text REFERENCES members(id) ON DELETE CASCADE;--> statement-breakpoint
CREATE UNIQUE INDEX `invites_secret_unique` ON `invites` (`secret_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `members_name_unique` ON `members` (`name_key`);