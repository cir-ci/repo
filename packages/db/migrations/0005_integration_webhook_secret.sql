ALTER TABLE "integration_projects" ADD COLUMN "own_webhook_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integration_projects" ADD COLUMN "shared_webhook_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "integrations" ADD COLUMN "encrypted_webhook_secret" text;