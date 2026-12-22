CREATE TABLE `push_subscriptions` (
	`endpoint` text PRIMARY KEY,
	`device_id` text,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`alerts` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_push_subscriptions_device_id_devices_id_fk` FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `push_subscriptions_device_idx` ON `push_subscriptions` (`device_id`);