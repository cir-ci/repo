ALTER TABLE "screenshot_diffs" ADD COLUMN "footprint" text;--> statement-breakpoint
ALTER TABLE "screenshot_diffs" ADD COLUMN "changed_areas" jsonb;