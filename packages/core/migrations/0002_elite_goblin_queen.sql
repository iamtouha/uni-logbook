CREATE TABLE `pending_change` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`requested_at` text NOT NULL,
	`client_name` text,
	`session_id` text,
	`tool` text NOT NULL,
	`input` text NOT NULL,
	`summary` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`decided_at` text,
	`result` text,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `pending_change_status_idx` ON `pending_change` (`status`,`requested_at`);--> statement-breakpoint
ALTER TABLE `change_log` ADD `batch_id` text;--> statement-breakpoint
CREATE INDEX `change_log_batch_idx` ON `change_log` (`batch_id`);