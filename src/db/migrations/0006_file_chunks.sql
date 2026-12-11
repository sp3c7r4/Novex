CREATE TABLE `file_chunks` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`text` text NOT NULL,
	`page` integer,
	`section` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `file_chunks_file_idx` ON `file_chunks` (`file_id`);--> statement-breakpoint
CREATE INDEX `file_chunks_workspace_idx` ON `file_chunks` (`workspace_id`);