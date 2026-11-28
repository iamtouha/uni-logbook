CREATE TABLE `expense` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`program_id` text,
	`category` text NOT NULL,
	`label` text NOT NULL,
	`amount` real NOT NULL,
	`currency` text NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`due_date` text,
	`paid_on` text,
	`url` text,
	`note` text,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `expense_program_idx` ON `expense` (`program_id`);--> statement-breakpoint
ALTER TABLE `date_event` ADD `expense_id` text REFERENCES expense(id);--> statement-breakpoint
CREATE INDEX `date_event_expense_idx` ON `date_event` (`expense_id`);