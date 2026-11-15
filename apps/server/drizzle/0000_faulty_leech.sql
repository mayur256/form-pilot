CREATE TABLE `answers` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`question` text NOT NULL,
	`aliases` text NOT NULL,
	`value` text NOT NULL,
	`kind` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `answers_key_unique` ON `answers` (`key`);--> statement-breakpoint
CREATE TABLE `applications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`url` text NOT NULL,
	`domain` text NOT NULL,
	`company` text,
	`role` text,
	`started_at` text NOT NULL,
	`fields_total` integer DEFAULT 0 NOT NULL,
	`fields_filled` integer DEFAULT 0 NOT NULL,
	`fields_corrected` integer DEFAULT 0 NOT NULL,
	`tokens` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `corrections` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`domain` text NOT NULL,
	`signature` text NOT NULL,
	`label` text NOT NULL,
	`old_value` text,
	`new_value` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `llm_usage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`application_id` integer,
	`purpose` text NOT NULL,
	`model` text NOT NULL,
	`tokens_in` integer NOT NULL,
	`tokens_out` integer NOT NULL,
	`day` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `llm_usage_day_idx` ON `llm_usage` (`day`);--> statement-breakpoint
CREATE INDEX `llm_usage_app_idx` ON `llm_usage` (`application_id`);--> statement-breakpoint
CREATE TABLE `mapping_cache` (
	`domain` text NOT NULL,
	`signature` text NOT NULL,
	`decision_json` text NOT NULL,
	`hits` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`domain`, `signature`)
);
--> statement-breakpoint
CREATE TABLE `profile` (
	`id` integer PRIMARY KEY NOT NULL,
	`json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`json` text NOT NULL,
	`updated_at` text NOT NULL
);
