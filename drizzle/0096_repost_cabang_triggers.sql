-- A hosted competition never holds a cabang or a repost image, a repost never holds a Lomba-level
-- topic or prize, a cabang never moves to another competition, and a published repost's cabang are
-- complete at commit.
--
-- Naming a column in BEFORE UPDATE OF puts that column into the trigger definition, so Postgres
-- refuses ALTER COLUMN ... TYPE on it (SQLSTATE 0A000). A migration that reshapes a
-- competition_id column listed below drops the trigger first and creates it again afterwards.
--
-- This file uses no enum value that the migration before it adds.
CREATE OR REPLACE TRIGGER "competition_categories_requires_repost"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_categories"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_requires_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_repost_images_requires_repost"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_repost_images"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_requires_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_topics_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_topics"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_prizes_repost_not_hosted"
  BEFORE INSERT OR UPDATE OF "competition_id" ON "competition_prizes"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_child_rejects_repost"();
--> statement-breakpoint
-- The checks below read the cabang of one competition, so a row that moved would leave its old
-- competition unchecked. An update that writes the competition it already holds passes.
CREATE OR REPLACE FUNCTION "competition_categories_competition_locked"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."competition_id" IS DISTINCT FROM NEW."competition_id" THEN
    RAISE EXCEPTION 'category_competition_locked'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = TG_NAME;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE TRIGGER "competition_categories_competition_locked"
  BEFORE UPDATE OF "competition_id" ON "competition_categories"
  FOR EACH ROW
  EXECUTE FUNCTION "competition_categories_competition_locked"();
--> statement-breakpoint
-- Checks the cabang of one published repost. It locks the competition row first, so two
-- transactions on one repost check one after the other, and the second reads the first one's
-- committed rows. It reads the row by id and never takes a status or a date from the row that
-- fired the trigger, because a deferred event carries the row as it was when it fired and not as
-- it is at commit. A competition that is missing (a cascade or a teardown), hosted, not published
-- or soft-deleted passes. The check never writes: the service keeps the repost's close equal to
-- its latest cabang close and this refuses a mismatch.
CREATE OR REPLACE FUNCTION "repost_categories_require_complete"(parent_id text) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  repost RECORD;
BEGIN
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
        btrim(c."title") = ''
        OR c."registration_end_at" IS NULL
        OR c."audience" IS NULL
        OR c."fee_state" IS NULL
        OR (
          SELECT count(*) FROM "competition_category_topics" t WHERE t."category_id" = c."id"
        ) NOT BETWEEN 1 AND 5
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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "competitions_check_repost_categories"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM "repost_categories_require_complete"(NEW."id");
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- A cabang never changes competition, so the competition of the row that fired is the one to check.
CREATE OR REPLACE FUNCTION "competition_categories_check_repost_categories"() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM "repost_categories_require_complete"(OLD."competition_id");
    RETURN NULL;
  END IF;
  PERFORM "repost_categories_require_complete"(NEW."competition_id");
  RETURN NULL;
END;
$$;
--> statement-breakpoint
-- Serves the cabang topics and the cabang fee waves. A row whose cabang is gone passes: the cabang
-- delete that removed it is checked by its own trigger. A row that moves to another cabang checks
-- both cabang.
CREATE OR REPLACE FUNCTION "competition_category_children_check_repost_categories"() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  old_category_id text;
  new_category_id text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    old_category_id := OLD."category_id";
  END IF;
  IF TG_OP <> 'DELETE' THEN
    new_category_id := NEW."category_id";
  END IF;

  PERFORM "repost_categories_require_complete"("competition_id")
  FROM "competition_categories"
  WHERE "id" = old_category_id;

  IF new_category_id IS DISTINCT FROM old_category_id THEN
    PERFORM "repost_categories_require_complete"("competition_id")
    FROM "competition_categories"
    WHERE "id" = new_category_id;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "competitions_repost_categories_complete"
  AFTER INSERT OR UPDATE ON "competitions"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW."channel" <> 'hosted')
  EXECUTE FUNCTION "competitions_check_repost_categories"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "competition_categories_repost_categories_complete"
  AFTER INSERT OR UPDATE OR DELETE ON "competition_categories"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "competition_categories_check_repost_categories"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "competition_category_topics_repost_categories_complete"
  AFTER INSERT OR UPDATE OR DELETE ON "competition_category_topics"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "competition_category_children_check_repost_categories"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "competition_category_fee_waves_repost_categories_complete"
  AFTER INSERT OR UPDATE OR DELETE ON "competition_category_fee_waves"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION "competition_category_children_check_repost_categories"();
