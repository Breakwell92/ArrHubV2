CREATE TABLE `import_results` (
	`download_item_id` text PRIMARY KEY,
	`held_reason` text,
	`result` text,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_import_results_download_item_id_download_items_id_fk` FOREIGN KEY (`download_item_id`) REFERENCES `download_items`(`id`) ON DELETE CASCADE
);
