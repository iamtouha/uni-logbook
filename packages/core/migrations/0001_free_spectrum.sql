CREATE TABLE `saved_view` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`filter` text DEFAULT '{}' NOT NULL,
	`columns` text DEFAULT '[]' NOT NULL,
	`sort` text DEFAULT '[]' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_field_value` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`program_id` text NOT NULL,
	`field_id` text NOT NULL,
	`value` text,
	`source_url` text,
	`verified` integer DEFAULT false NOT NULL,
	`checked_at` text,
	`is_estimated` integer DEFAULT false NOT NULL,
	`note` text,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`field_id`) REFERENCES `field_definition`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_field_value`("id", "created_at", "updated_at", "deleted_at", "program_id", "field_id", "value", "source_url", "verified", "checked_at", "is_estimated", "note") SELECT "id", "created_at", "updated_at", "deleted_at", "program_id", "field_id", "value", "source_url", "verified", "checked_at", "is_estimated", "note" FROM `field_value`;--> statement-breakpoint
DROP TABLE `field_value`;--> statement-breakpoint
ALTER TABLE `__new_field_value` RENAME TO `field_value`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `field_value_unique` ON `field_value` (`program_id`,`field_id`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `field_value_field_idx` ON `field_value` (`field_id`);