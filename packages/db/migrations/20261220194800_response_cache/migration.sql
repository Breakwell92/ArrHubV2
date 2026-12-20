CREATE TABLE `cache` (
	`namespace` text NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` text NOT NULL,
	CONSTRAINT `cache_pk` PRIMARY KEY(`namespace`, `key`)
);
--> statement-breakpoint
CREATE INDEX `cache_expires_at_idx` ON `cache` (`expires_at`);