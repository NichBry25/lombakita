-- The completeness triggers of the cabang tables are deferred, and this file alters competition_categories.
-- Postgres refuses that while a trigger event on the table is pending, and every pending migration runs
-- in one transaction. So every constraint from here on is checked at its own statement.
SET CONSTRAINTS ALL IMMEDIATE;
--> statement-breakpoint
-- A save locks competitions first, so the migration takes the same order and cannot end in a deadlock.
LOCK TABLE "competitions", "competition_categories", "competition_category_fee_waves" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
ALTER TABLE "competition_categories" DROP CONSTRAINT "competition_categories_city_chk";--> statement-breakpoint
ALTER TABLE "competition_categories" DROP CONSTRAINT "competition_categories_registration_instructions_chk";--> statement-breakpoint
ALTER TABLE "competition_category_fee_waves" DROP CONSTRAINT "competition_category_fee_waves_position_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_repost_published_city_chk";--> statement-breakpoint
DROP INDEX "competition_category_fee_waves_one_open_ended_idx";--> statement-breakpoint
ALTER TABLE "competition_category_fee_waves" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "organizer_website_typed_url" text;--> statement-breakpoint
CREATE UNIQUE INDEX "competition_category_fee_waves_one_open_ended_idx" ON "competition_category_fee_waves" USING btree ("category_id") WHERE "competition_category_fee_waves"."ends_on" IS NULL AND "competition_category_fee_waves"."name" IS NULL;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_city_chk" CHECK ("competition_categories"."location_city" IS NULL OR "competition_categories"."location" IS NULL OR "competition_categories"."location" IN ('offline', 'hybrid'));--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_registration_instructions_chk" CHECK ("competition_categories"."registration_instructions" IS NULL OR ("competition_categories"."registration_instructions" ~ '[^[:space:]]' AND char_length("competition_categories"."registration_instructions") <= 2000));--> statement-breakpoint
ALTER TABLE "competition_category_fee_waves" ADD CONSTRAINT "competition_category_fee_waves_name_chk" CHECK ("competition_category_fee_waves"."name" IS NULL OR ("competition_category_fee_waves"."name" ~ '[^[:space:]]' AND char_length("competition_category_fee_waves"."name") <= 80));--> statement-breakpoint
ALTER TABLE "competition_category_fee_waves" ADD CONSTRAINT "competition_category_fee_waves_position_chk" CHECK ("competition_category_fee_waves"."position" BETWEEN 0 AND 9);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_organizer_website_typed_url_chk" CHECK ("competitions"."organizer_website_typed_url" IS NULL OR "competitions"."channel" = 'staff_repost');--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_published_city_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR "competitions"."location_city" IS NULL OR "competitions"."location" IS NULL OR "competitions"."location" IN ('offline', 'hybrid'));--> statement-breakpoint
-- The notes of the Instagram reader can hold a name or a phone number, and only a draft is reviewed
-- with them.
UPDATE "competitions" SET "worker_review_notes" = NULL WHERE "status" <> 'draft' AND "worker_review_notes" IS NOT NULL;