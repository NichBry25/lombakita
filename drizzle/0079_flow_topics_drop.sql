DROP TABLE "competition_tags" CASCADE;--> statement-breakpoint
ALTER TABLE "competitions" DROP COLUMN "category";--> statement-breakpoint
DROP TYPE "public"."competition_category";