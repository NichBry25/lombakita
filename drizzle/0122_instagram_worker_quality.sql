ALTER TYPE "public"."instagram_seen_post_outcome" ADD VALUE 'watermark';--> statement-breakpoint
ALTER TYPE "public"."instagram_seen_post_outcome" ADD VALUE 'below_bar_draft';--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "worker_missing_fields" jsonb;--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_worker_missing_fields_worker_only_chk" CHECK ("competitions"."worker_missing_fields" IS NULL OR "competitions"."repost_origin" IS NOT NULL);