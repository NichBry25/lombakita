-- The lock on the competition row only makes the second of two concurrent checks read the first
-- one's committed rows when every statement gets a fresh snapshot, which is READ COMMITTED only.
-- Under a higher level the check could pass on a snapshot that lacks that commit (Rule 25), so the
-- function refuses to run there. A title made only of whitespace of any kind is blank.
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
