-- IGDB's terms (Twitch's developer agreement) allow its content to be cached for 24 hours, and no
-- more. A game keeps only its IGDB id: its name stands in as "IGDB game <id>", and the rest IGDB
-- gave is cleared. The server fills them in from IGDB, or its day-long cache, when it needs them.
UPDATE `titles` SET
	`title` = COALESCE(
		'IGDB game ' || (
			SELECT `value` FROM `external_ids`
			WHERE `external_ids`.`title_id` = `titles`.`id` AND `external_ids`.`provider` = 'igdb'
		),
		`title`
	),
	`sort_title` = NULL,
	`original_title` = NULL,
	`year` = NULL,
	`release_date` = NULL,
	`runtime_minutes` = NULL,
	`original_language` = NULL,
	`alternative_titles` = '[]',
	`overview` = NULL,
	`poster_url` = NULL,
	`backdrop_url` = NULL
WHERE `media_type` = 'game';
--> statement-breakpoint
-- The image addresses of IGDB covers, which were kept as long as TMDB's. They are handed out again,
-- for a day, when a game is shown.
DELETE FROM `cache` WHERE `namespace` = 'images' AND `value` LIKE '%://images.igdb.com/%';
