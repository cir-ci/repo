ALTER TABLE "build_checks" ADD COLUMN "reported_state" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "deferrals" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "reviews" ADD COLUMN "inherited_from" uuid;--> statement-breakpoint
ALTER TABLE "snapshot_reviews" ADD COLUMN "inherited_from" uuid;--> statement-breakpoint
CREATE INDEX "reviews_inherited_idx" ON "reviews" USING btree ("inherited_from") WHERE "reviews"."inherited_from" is not null;--> statement-breakpoint
CREATE INDEX "snapshot_reviews_inherited_idx" ON "snapshot_reviews" USING btree ("inherited_from") WHERE "snapshot_reviews"."inherited_from" is not null;