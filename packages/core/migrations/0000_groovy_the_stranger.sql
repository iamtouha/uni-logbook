CREATE TABLE `change_log` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`at` text NOT NULL,
	`actor` text NOT NULL,
	`client_name` text,
	`session_id` text,
	`batch_id` text,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`op` text NOT NULL,
	`before` text,
	`after` text,
	`undone_at` text,
	`purged_at` text
);
--> statement-breakpoint
CREATE INDEX `change_log_entity_idx` ON `change_log` (`entity`,`entity_id`);--> statement-breakpoint
CREATE INDEX `change_log_session_idx` ON `change_log` (`session_id`);--> statement-breakpoint
CREATE INDEX `change_log_at_idx` ON `change_log` (`at`);--> statement-breakpoint
CREATE INDEX `change_log_batch_idx` ON `change_log` (`batch_id`);--> statement-breakpoint
CREATE TABLE `checklist_item` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`program_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'todo' NOT NULL,
	`due_date` text,
	`link` text,
	`field_value_id` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`field_value_id`) REFERENCES `field_value`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `checklist_item_program_idx` ON `checklist_item` (`program_id`);--> statement-breakpoint
CREATE TABLE `contact` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`email` text,
	`role` text,
	`profile_url` text,
	`lab_name` text,
	`lab_url` text,
	`research_fit` text
);
--> statement-breakpoint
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
CREATE TABLE `date_event` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`program_id` text,
	`contact_id` text,
	`outreach_id` text,
	`letter_request_id` text,
	`expense_id` text,
	`kind` text NOT NULL,
	`label` text,
	`date` text NOT NULL,
	`time` text,
	`timezone` text NOT NULL,
	`timezone_assumed` integer DEFAULT false NOT NULL,
	`end_date` text,
	`is_estimated` integer DEFAULT false NOT NULL,
	`source_url` text,
	`verified` integer DEFAULT false NOT NULL,
	`note` text,
	`remind_days_before` text DEFAULT '[14,7,2,0]' NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outreach_id`) REFERENCES `outreach`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`letter_request_id`) REFERENCES `letter_request`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`expense_id`) REFERENCES `expense`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `date_event_date_idx` ON `date_event` (`date`);--> statement-breakpoint
CREATE INDEX `date_event_program_idx` ON `date_event` (`program_id`);--> statement-breakpoint
CREATE INDEX `date_event_outreach_idx` ON `date_event` (`outreach_id`);--> statement-breakpoint
CREATE INDEX `date_event_letter_idx` ON `date_event` (`letter_request_id`);--> statement-breakpoint
CREATE INDEX `date_event_expense_idx` ON `date_event` (`expense_id`);--> statement-breakpoint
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
CREATE TABLE `field_definition` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`key` text NOT NULL,
	`label` text NOT NULL,
	`group` text DEFAULT 'Other' NOT NULL,
	`help_text` text,
	`type` text NOT NULL,
	`options` text,
	`applies_to` text DEFAULT '{}' NOT NULL,
	`show_in_table` integer DEFAULT false NOT NULL,
	`show_as_tag` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`scope` text DEFAULT 'global' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `field_definition_key_unique` ON `field_definition` (`key`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `field_value` (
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
CREATE UNIQUE INDEX `field_value_unique` ON `field_value` (`program_id`,`field_id`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `field_value_field_idx` ON `field_value` (`field_id`);--> statement-breakpoint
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
CREATE TABLE `letter_request` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`recommender_id` text NOT NULL,
	`program_id` text NOT NULL,
	`requested_at` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`reminder_due` text,
	FOREIGN KEY (`recommender_id`) REFERENCES `recommender`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `letter_request_program_idx` ON `letter_request` (`program_id`);--> statement-breakpoint
CREATE INDEX `letter_request_recommender_idx` ON `letter_request` (`recommender_id`);--> statement-breakpoint
CREATE TABLE `my_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`home_timezone` text DEFAULT 'Asia/Dhaka' NOT NULL,
	`test_scores` text DEFAULT '[]' NOT NULL,
	`gpas` text DEFAULT '[]' NOT NULL,
	`degrees_held` text DEFAULT '[]' NOT NULL,
	CONSTRAINT "my_profile_single_row" CHECK("my_profile"."id" = 'me')
);
--> statement-breakpoint
CREATE TABLE `outreach` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`contact_id` text NOT NULL,
	`program_id` text,
	`sent_at` text NOT NULL,
	`subject` text,
	`summary` text,
	`reply_status` text DEFAULT 'waiting' NOT NULL,
	`replied_at` text,
	`follow_up_due` text,
	`next_step` text,
	FOREIGN KEY (`contact_id`) REFERENCES `contact`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `outreach_contact_idx` ON `outreach` (`contact_id`);--> statement-breakpoint
CREATE INDEX `outreach_program_idx` ON `outreach` (`program_id`);--> statement-breakpoint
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
CREATE TABLE `program` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`university` text NOT NULL,
	`department` text,
	`program_name` text NOT NULL,
	`country` text,
	`city` text,
	`degree` text,
	`program_type` text DEFAULT 'degree' NOT NULL,
	`degree_level` text DEFAULT 'other' NOT NULL,
	`intake` text,
	`intake_start` text,
	`language_of_instruction` text,
	`duration_months` integer,
	`program_url` text,
	`portal_url` text,
	`portal_username` text,
	`tuition_amount` real,
	`tuition_currency` text,
	`tuition_period` text,
	`funding_model` text DEFAULT 'unknown' NOT NULL,
	`funding_notes` text,
	`priority` integer DEFAULT 3 NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`notes` text,
	`stage` text DEFAULT 'researching' NOT NULL,
	CONSTRAINT "program_priority_range" CHECK("program"."priority" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE INDEX `program_stage_idx` ON `program` (`stage`);--> statement-breakpoint
CREATE TABLE `program_contact` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`program_id` text NOT NULL,
	`contact_id` text NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contact`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `program_contact_unique` ON `program_contact` (`program_id`,`contact_id`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `program_contact_contact_idx` ON `program_contact` (`contact_id`);--> statement-breakpoint
CREATE TABLE `program_template` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`program_id` text NOT NULL,
	`template_id` text NOT NULL,
	`template_version` integer NOT NULL,
	`applied_at` text NOT NULL,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`template_id`) REFERENCES `requirement_template`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `program_template_unique` ON `program_template` (`program_id`,`template_id`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `program_template_template_idx` ON `program_template` (`template_id`);--> statement-breakpoint
CREATE TABLE `ranking` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`program_id` text NOT NULL,
	`system` text NOT NULL,
	`year` integer,
	`rank_text` text NOT NULL,
	`rank_min` integer,
	FOREIGN KEY (`program_id`) REFERENCES `program`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ranking_program_idx` ON `ranking` (`program_id`);--> statement-breakpoint
CREATE TABLE `recommender` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`email` text,
	`relation` text
);
--> statement-breakpoint
CREATE TABLE `requirement_template` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`description` text,
	`tags` text DEFAULT '[]' NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`items` text DEFAULT '{"fields":[],"checklist":[],"dates":[]}' NOT NULL
);
--> statement-breakpoint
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
CREATE TABLE `setting` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`key` text NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `setting_key_unique` ON `setting` (`key`);