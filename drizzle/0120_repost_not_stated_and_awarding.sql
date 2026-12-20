ALTER TYPE "public"."competition_topic" ADD VALUE 'poster' BEFORE 'performing_arts';--> statement-breakpoint
ALTER TYPE "public"."competition_topic" ADD VALUE 'health' BEFORE 'photography';--> statement-breakpoint
ALTER TYPE "public"."competition_topic" ADD VALUE 'video' BEFORE 'presentation';--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "audience_not_stated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD COLUMN "topics_not_stated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "competitions" ADD COLUMN "awarding_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "competition_categories" ADD CONSTRAINT "competition_categories_audience_not_stated_chk" CHECK (NOT "competition_categories"."audience_not_stated" OR "competition_categories"."audience" IS NULL);--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_awarding_repost_only_chk" CHECK ("competitions"."channel" <> 'hosted' OR "competitions"."awarding_at" IS NULL);
--> statement-breakpoint
-- repost_categories_require_complete as 0098 wrote it, with two changes: a cabang marked
-- audience_not_stated passes with no audience, and a cabang marked topics_not_stated passes with no
-- topic and is refused while it still holds one. Nothing here uses a topic value this file adds.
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

  SELECT "channel", "status", "deleted_at", "registration_end_at", "registration_end_has_time"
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
END;
$$;
