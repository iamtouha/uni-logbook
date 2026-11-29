ALTER TABLE `cv` ADD `theme` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `cv_section` ADD `side` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `cv_section` ADD `numbered` integer DEFAULT false NOT NULL;