ALTER TABLE "builds" ADD COLUMN "pr_title" text;--> statement-breakpoint
ALTER TABLE "builds" ADD COLUMN "pr_title_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "builds" ADD COLUMN "commit_title" text;