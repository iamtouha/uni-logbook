ALTER TABLE `outreach` ADD `message_id` text;--> statement-breakpoint
ALTER TABLE `outreach` ADD `reply_message_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `outreach_message_id_unique` ON `outreach` (`message_id`) WHERE deleted_at IS NULL;