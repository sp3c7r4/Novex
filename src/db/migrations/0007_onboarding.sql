ALTER TABLE `users` ADD `onboarded_at` integer;--> statement-breakpoint
ALTER TABLE `users` ADD `purpose` text;--> statement-breakpoint
/* Accounts that exist before onboarding was added are treated as onboarded. */
UPDATE `users` SET `onboarded_at` = `created_at` WHERE `onboarded_at` IS NULL;
