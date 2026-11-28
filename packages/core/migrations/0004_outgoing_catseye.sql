CREATE TABLE `cv` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`base_id` text,
	`program_id` text,
	`layout` text DEFAULT 'classic' NOT NULL,
	`paper` text DEFAULT 'a4' NOT NULL,
	`header` text DEFAULT '{}' NOT NULL,
	`summary` text,
	`overlay` text,
	FOREIGN KEY (`base_id`) REFERENCES `cv`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cv_variant_unique` ON `cv` (`base_id`,`program_id`) WHERE deleted_at IS NULL AND base_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `cv_program_idx` ON `cv` (`program_id`);--> statement-breakpoint
CREATE TABLE `cv_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`section_id` text NOT NULL,
	`title` text NOT NULL,
	`org` text,
	`location` text,
	`start` text,
	`end` text,
	`url` text,
	`description` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`section_id`) REFERENCES `cv_section`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cv_entry_section_idx` ON `cv_entry` (`section_id`);--> statement-breakpoint
CREATE TABLE `cv_export_job` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`cv_id` text NOT NULL,
	`program_id` text,
	`checklist_item_id` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`file_id` text,
	`error` text,
	`actor` text NOT NULL,
	`client_name` text,
	`session_id` text,
	`batch_id` text,
	FOREIGN KEY (`cv_id`) REFERENCES `cv`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checklist_item_id`) REFERENCES `checklist_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`file_id`) REFERENCES `file`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cv_export_job_status_idx` ON `cv_export_job` (`status`);--> statement-breakpoint
CREATE TABLE `cv_section` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`cv_id` text NOT NULL,
	`title` text NOT NULL,
	`kind` text DEFAULT 'entries' NOT NULL,
	`body` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`cv_id`) REFERENCES `cv`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cv_section_cv_idx` ON `cv_section` (`cv_id`);--> statement-breakpoint
CREATE TABLE `file` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`original_name` text NOT NULL,
	`ext` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`kind` text,
	`note` text,
	`source` text DEFAULT 'upload' NOT NULL,
	`cv_id` text,
	FOREIGN KEY (`cv_id`) REFERENCES `cv`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `file_sha_idx` ON `file` (`sha256`);--> statement-breakpoint
CREATE INDEX `file_kind_idx` ON `file` (`kind`);--> statement-breakpoint
CREATE TABLE `file_link` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`file_id` text NOT NULL,
	`program_id` text NOT NULL,
	`checklist_item_id` text,
	FOREIGN KEY (`file_id`) REFERENCES `file`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checklist_item_id`) REFERENCES `checklist_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `file_link_program_unique` ON `file_link` (`file_id`,`program_id`) WHERE deleted_at IS NULL AND checklist_item_id IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `file_link_item_unique` ON `file_link` (`file_id`,`checklist_item_id`) WHERE deleted_at IS NULL AND checklist_item_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `file_link_program_idx` ON `file_link` (`program_id`);--> statement-breakpoint
CREATE INDEX `file_link_item_idx` ON `file_link` (`checklist_item_id`);--> statement-breakpoint
ALTER TABLE `change_log` ADD `purged_at` text;