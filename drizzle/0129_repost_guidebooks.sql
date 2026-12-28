-- The completeness triggers of the cabang tables are deferred, and this file alters competition_categories.
-- Postgres refuses that while a trigger event on the table is pending, and every pending migration runs
-- in one transaction. So every constraint from here on is checked at its own statement.
SET CONSTRAINTS ALL IMMEDIATE;
--> statement-breakpoint
CREATE TABLE "repost_guidebooks" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"competition_id" text NOT NULL,
	"position" smallint NOT NULL,
	"name" text NOT NULL,
	"url" text,
	"file_id" text,
	CONSTRAINT "repost_guidebooks_position_chk" CHECK ("repost_guidebooks"."position" >= 0),
	CONSTRAINT "repost_guidebooks_name_chk" CHECK ("repost_guidebooks"."name" ~ '[^[:space:]]' AND char_length("repost_guidebooks"."name") <= 80),
	CONSTRAINT "repost_guidebooks_link_or_file_chk" CHECK (("repost_guidebooks"."url" IS NULL) <> ("repost_guidebooks"."file_id" IS NULL)),
	CONSTRAINT "repost_guidebooks_url_not_blank_chk" CHECK ("repost_guidebooks"."url" IS NULL OR "repost_guidebooks"."url" ~ '[^[:space:]]')
);
--> statement-breakpoint
-- The foreign keys come before the new column, so competitions is locked before competition_categories, the order every save takes.
ALTER TABLE "repost_guidebooks" ADD CONSTRAINT "repost_guidebooks_competition_id_competitions_id_fk" FOREIGN KEY ("competition_id") REFERENCES "public"."competitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repost_guidebooks" ADD CONSTRAINT "repost_guidebooks_file_fk" FOREIGN KEY ("competition_id","file_id") REFERENCES "public"."repost_guidebook_files"("competition_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "registration_instructions" text;--> statement-breakpoint
CREATE UNIQUE INDEX "repost_guidebooks_competition_id_position_idx" ON "repost_guidebooks" USING btree ("competition_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "repost_guidebooks_file_id_unique_idx" ON "repost_guidebooks" USING btree ("file_id");--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_registration_instructions_chk" CHECK ("competition_categories"."registration_instructions" IS NULL OR ("competition_categories"."registration_instructions" ~ '[^[:space:]]' AND char_length("competition_categories"."registration_instructions") <= 1000));
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "repost_guidebooks_requires_repost"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "repost_guidebooks"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_requires_repost"();
--> statement-breakpoint
-- The completeness check of a published repost. A removed repost passes, so a removal always goes
-- through, and a restore is checked again. Every cabang holds a sign-up link, a text on how to
-- register or an old guidebook, or its repost holds a guidebook in its list. The application asks
-- for a link or the text. This check is looser, so a repost that was published with a guidebook
-- alone stays published. While cabang_fields_moved_at is null, the sign-up link of the repost row
-- counts for every cabang.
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
      AND coalesce(c."registration_instructions", '') !~ '[^[:space:]]'
      AND NOT EXISTS (
        SELECT 1 FROM "repost_guidebooks" g WHERE g."competition_id" = parent_id
      )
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "repost_guidebooks_check_repost_categories"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM "repost_categories_require_complete"(OLD."competition_id");
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."competition_id" IS DISTINCT FROM NEW."competition_id" THEN
      PERFORM "repost_categories_require_complete"(OLD."competition_id");
    END IF;
  END IF;
  PERFORM "repost_categories_require_complete"(NEW."competition_id");
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "repost_guidebooks_repost_categories_complete"
  AFTER INSERT OR UPDATE OR DELETE ON "repost_guidebooks"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "repost_guidebooks_check_repost_categories"();