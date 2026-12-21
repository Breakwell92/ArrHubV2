ALTER TABLE `quality_profiles` ADD `media_type` text;--> statement-breakpoint
-- The built-in profiles are named after their type, such as "Films HD-1080p".
UPDATE `quality_profiles` SET `media_type` = 'film' WHERE `name` LIKE 'Films %';--> statement-breakpoint
UPDATE `quality_profiles` SET `media_type` = 'series' WHERE `name` LIKE 'Series %';--> statement-breakpoint
UPDATE `quality_profiles` SET `media_type` = 'anime' WHERE `name` LIKE 'Anime %';
