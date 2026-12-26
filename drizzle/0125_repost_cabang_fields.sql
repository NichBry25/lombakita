-- The completeness triggers of the cabang tables are deferred, and this file alters competition_categories.
-- Postgres refuses that while a trigger event on the table is pending, and every pending migration runs
-- in one transaction. So every constraint from here on is checked at its own statement.
SET CONSTRAINTS ALL IMMEDIATE;
--> statement-breakpoint
ALTER TYPE "public"."instagram_seen_post_outcome" ADD VALUE 'not_lomba';--> statement-breakpoint
CREATE TABLE "repost_guidebook_files" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"competition_id" text NOT NULL,
	"r2_key" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repost_guidebook_files_r2_key_prefix_chk" CHECK (left("repost_guidebook_files"."r2_key", char_length('repost-guidebooks/' || "repost_guidebook_files"."competition_id" || '/')) = 'repost-guidebooks/' || "repost_guidebook_files"."competition_id" || '/' AND substr("repost_guidebook_files"."r2_key", char_length('repost-guidebooks/' || "repost_guidebook_files"."competition_id" || '/') + 1) ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$')
);
--> statement-breakpoint
ALTER TABLE "competition_categories" DROP CONSTRAINT "competition_categories_description_length_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_repost_published_original_post_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_hosted_no_repost_columns_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_repost_published_required_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_published_repost_not_blank_chk";--> statement-breakpoint
ALTER TABLE "competitions" DROP CONSTRAINT "competitions_registration_url_pair_chk";--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "registration_url" text;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "registration_url_key" text;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "guidebook_url" text;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "guidebook_file_id" text;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "registration_start_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "event_start_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "event_end_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "location" "competition_location";--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "location_city" text;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "cabang_fields_moved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "instagram_seen_posts" ADD COLUMN "permalink" text;--> statement-breakpoint
ALTER TABLE "repost_guidebook_files" ADD CONSTRAINT "repost_guidebook_files_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "repost_guidebook_files_r2_key_unique_idx" ON "repost_guidebook_files" USING btree ("r2_key");--> statement-breakpoint
CREATE UNIQUE INDEX "repost_guidebook_files_competition_id_id_unique_idx" ON "repost_guidebook_files" USING btree ("competition_id","id");--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_guidebook_file_fk" FOREIGN KEY ("competition_id","guidebook_file_id") REFERENCES "public"."repost_guidebook_files"("competition_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competition_categories_registration_url_key_idx" ON "competition_categories" USING btree ("registration_url_key");--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_registration_url_pair_chk" CHECK (("competition_categories"."registration_url" IS NULL) = ("competition_categories"."registration_url_key" IS NULL));--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_city_chk" CHECK ("competition_categories"."location_city" IS NULL OR ("competition_categories"."location" IS NOT NULL AND "competition_categories"."location" IN ('offline', 'hybrid')));--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_description_length_chk" CHECK ("competition_categories"."description" IS NULL OR char_length("competition_categories"."description") <= 2000);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_hosted_no_repost_columns_chk" CHECK ("competitions"."channel" <> 'hosted' OR ("competitions"."organizer_display_name" IS NULL AND "competitions"."organizer_website_url" IS NULL AND "competitions"."source_platform" IS NULL AND "competitions"."source_platform_other" IS NULL AND "competitions"."source_account" IS NULL AND "competitions"."source_taken_on" IS NULL AND "competitions"."original_post_url" IS NULL AND "competitions"."original_post_url_key" IS NULL AND "competitions"."registration_url" IS NULL AND "competitions"."registration_url_key" IS NULL AND "competitions"."poster_r2_key" IS NULL AND "competitions"."registration_end_has_time" IS NULL AND "competitions"."repost_fee_state" IS NULL AND "competitions"."repost_fee_basis" IS NULL AND "competitions"."repost_fee_amount" IS NULL AND "competitions"."prize_total_amount" IS NULL AND "competitions"."claimed_at" IS NULL AND "competitions"."claimed_by_user_id" IS NULL AND "competitions"."taken_down_at" IS NULL AND "competitions"."taken_down_kind" IS NULL AND "competitions"."taken_down_reason" IS NULL AND "competitions"."taken_down_by_user_id" IS NULL AND "competitions"."links_released_at" IS NULL AND "competitions"."links_released_by_user_id" IS NULL AND "competitions"."repost_origin" IS NULL AND "competitions"."possible_duplicate_of_id" IS NULL AND "competitions"."worker_review_notes" IS NULL AND "competitions"."organizer_instagram_handle" IS NULL AND "competitions"."cabang_fields_moved_at" IS NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_repost_published_required_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR ("competitions"."registration_end_at" IS NOT NULL AND "competitions"."registration_end_has_time" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_published_repost_not_blank_chk" CHECK ("competitions"."channel" = 'hosted' OR "competitions"."status" <> 'published' OR (("competitions"."organizer_display_name" IS NULL OR btrim("competitions"."organizer_display_name") <> '') AND ("competitions"."source_account" IS NULL OR btrim("competitions"."source_account") <> '') AND (coalesce(btrim("competitions"."organizer_display_name"), '') <> '' OR coalesce(btrim("competitions"."source_account"), '') <> '') AND btrim("competitions"."registration_url") <> '' AND btrim("competitions"."registration_url_key") <> ''));--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_registration_url_pair_chk" CHECK (("competitions"."registration_url" IS NULL) = ("competitions"."registration_url_key" IS NULL) OR ("competitions"."cabang_fields_moved_at" IS NOT NULL AND "competitions"."registration_url_key" IS NULL));
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "repost_guidebook_files_requires_repost"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "repost_guidebook_files"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_requires_repost"();
--> statement-breakpoint
-- A prize of a hosted competition passes. A prize of a repost is a text row of one cabang.
--
-- Naming a column in BEFORE UPDATE OF puts that column into the trigger definition, so Postgres
-- refuses ALTER COLUMN ... TYPE on it (SQLSTATE 0A000). A migration that reshapes a column listed
-- below drops the trigger first and creates it again afterwards.
CREATE OR REPLACE FUNCTION "competition_prizes_check_repost_row"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "competitions"
    WHERE "id" = NEW."competition_id" AND "channel" <> 'hosted'
  ) THEN
    RETURN NEW;
  END IF;
  IF NEW."category_id" IS NULL
    OR NEW."cash_amount" IS NOT NULL
    OR NEW."rank_label" IS NOT NULL
    OR NEW."is_certificate"
    OR coalesce(NEW."title", '') !~ '[^[:space:]]'
    OR char_length(NEW."title") > 300
    OR coalesce(NEW."description", '') !~ '[^[:space:]]'
    OR char_length(NEW."description") > 300
  THEN
    RAISE EXCEPTION 'repost_prize_invalid'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER "competition_prizes_repost_not_hosted" ON "competition_prizes";
--> statement-breakpoint
CREATE TRIGGER "competition_prizes_repost_text_only"
  BEFORE INSERT OR UPDATE OF "competition_id", "category_id", "title", "description", "cash_amount", "rank_label", "is_certificate" ON "competition_prizes"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_prizes_check_repost_row"();
--> statement-breakpoint
-- A save that writes the sign-up key of the repost row does not know the marker, so the values of the
-- repost stand on its row again.
CREATE OR REPLACE FUNCTION "competitions_reset_cabang_fields_marker"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW."cabang_fields_moved_at" := NULL;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competitions_registration_key_resets_cabang_marker"
  BEFORE UPDATE ON "competitions"
  FOR EACH ROW
  WHEN (OLD."registration_url_key" IS NULL AND NEW."registration_url_key" IS NOT NULL)
  EXECUTE FUNCTION "competitions_reset_cabang_fields_marker"();
--> statement-breakpoint
-- The completeness check of a published repost. A removed repost passes, so a removal always goes
-- through, and a restore is checked again. Every cabang holds a sign-up link, a guidebook link or a
-- guidebook file. While cabang_fields_moved_at is null, the sign-up link of the repost row counts
-- for every cabang.
CREATE OR REPLACE FUNCTION "repost_categories_require_complete"(parent_id text) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  repost RECORD;
BEGIN
  IF current_setting('transaction_isolation') IN ('repeatable read', 'serializable') THEN
    RAISE EXCEPTION 'repost_categories_check_needs_read_committed'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'repost_categories_require_complete';
  END IF;

  SELECT "channel", "status", "deleted_at", "registration_end_at", "registration_end_has_time",
    "taken_down_at", "cabang_fields_moved_at", "registration_url"
  INTO repost
  FROM "competitions"
  WHERE "id" = parent_id
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF repost."channel" = 'hosted' OR repost."status" <> 'published' OR repost."deleted_at" IS NOT NULL THEN
    RETURN;
  END IF;
  IF repost."taken_down_at" IS NOT NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM "competition_categories" WHERE "competition_id" = parent_id
  ) THEN
    RAISE EXCEPTION 'repost_categories_invalid'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'repost_categories_require_complete';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "competition_categories" c
    WHERE c."competition_id" = parent_id
      AND (
        c."title" !~ '[^[:space:]]'
        OR c."registration_end_at" IS NULL
        OR (c."audience" IS NULL AND NOT c."audience_not_stated")
        OR c."fee_state" IS NULL
        OR (
          NOT c."topics_not_stated"
          AND (
            SELECT count(*) FROM "competition_category_topics" t WHERE t."category_id" = c."id"
          ) NOT BETWEEN 1 AND 5
        )
        OR (
          c."topics_not_stated"
          AND EXISTS (
            SELECT 1 FROM "competition_category_topics" t WHERE t."category_id" = c."id"
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'repost_categories_invalid'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'repost_categories_require_complete';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "competition_categories" c
    WHERE c."competition_id" = parent_id
      AND (c."fee_state" = 'stated') IS DISTINCT FROM EXISTS (
        SELECT 1 FROM "competition_category_fee_waves" w WHERE w."category_id" = c."id"
      )
  ) THEN
    RAISE EXCEPTION 'repost_categories_invalid'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'repost_categories_require_complete';
  END IF;

  IF repost."registration_end_at" IS NULL THEN
    RAISE EXCEPTION 'repost_categories_invalid'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'repost_categories_require_complete';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "competition_categories"
    WHERE "competition_id" = parent_id
      AND "registration_end_at" > repost."registration_end_at"
  ) THEN
    RAISE EXCEPTION 'repost_categories_invalid'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'repost_categories_require_complete';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "competition_categories"
    WHERE "competition_id" = parent_id
      AND "registration_end_at" = repost."registration_end_at"
      AND "registration_end_has_time" IS NOT DISTINCT FROM repost."registration_end_has_time"
  ) THEN
    RAISE EXCEPTION 'repost_categories_invalid'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'repost_categories_require_complete';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "competition_categories" c
    WHERE c."competition_id" = parent_id
      AND coalesce(c."registration_url", '') !~ '[^[:space:]]'
      AND coalesce(c."guidebook_url", '') !~ '[^[:space:]]'
      AND c."guidebook_file_id" IS NULL
      AND (
        repost."cabang_fields_moved_at" IS NOT NULL
        OR coalesce(repost."registration_url", '') !~ '[^[:space:]]'
      )
  ) THEN
    RAISE EXCEPTION 'repost_categories_invalid'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'repost_categories_require_complete';
  END IF;
END;
$$;