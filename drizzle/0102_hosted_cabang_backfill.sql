-- A hosted competition may hold cabang, so the trigger that refused one goes, and every existing
-- hosted competition (deleted ones included) that holds none gets exactly one cabang carrying its
-- settings. The rows that point at the competition are then pointed at that cabang. Running the
-- file again changes nothing: a competition that holds a cabang is skipped by the insert, and a row
-- that holds a category_id is skipped by the updates.
--
-- The function competition_child_requires_repost stays, because other tables use it.
--
-- This file uses no enum value that the migration before it adds.
DROP TRIGGER IF EXISTS "competition_categories_requires_repost" ON "competition_categories";
--> statement-breakpoint
-- One statement, so the fee wave and the topics are written for exactly the cabang this run
-- inserted. A hosted individual competition stores team size 1 and 1, which a cabang refuses, so
-- team size is copied for team and both only. An empty audience is NULL on a cabang.
WITH "inserted_categories" AS (
  INSERT INTO "competition_categories" (
    "competition_id", "position", "title",
    "registration_end_at", "registration_end_has_time",
    "submission_deadline_at", "submission_deadline_has_time",
    "audience", "mode", "min_team_size", "max_team_size",
    "fee_state", "fee_basis", "prize_total_amount", "prize_first_amount", "description",
    "minimum_participant_entries", "participation_confirmed_at",
    "cancelled_at", "cancellation_reason", "result_announcement_at"
  )
  SELECT
    c."id", 0, c."title",
    c."registration_end_at",
    CASE WHEN c."registration_end_at" IS NOT NULL THEN true END,
    c."event_end_at",
    CASE WHEN c."event_end_at" IS NOT NULL THEN true END,
    CASE WHEN cardinality(c."audience") > 0 THEN c."audience" END,
    c."mode",
    CASE WHEN c."mode" IN ('team', 'both') THEN c."min_team_size" END,
    CASE WHEN c."mode" IN ('team', 'both') THEN c."max_team_size" END,
    CASE
      WHEN c."fee_amount" IS NULL OR c."fee_amount" = 0 THEN 'free'::"repost_fee_state"
      ELSE 'stated'::"repost_fee_state"
    END,
    NULL, NULL, NULL, NULL,
    c."minimum_participant_entries", c."participation_confirmed_at",
    CASE WHEN c."cancellation_reason" = 'insufficient_participants' THEN c."cancelled_at" END,
    CASE WHEN c."cancellation_reason" = 'insufficient_participants' THEN c."cancellation_reason" END,
    c."result_announcement_at"
  FROM "competitions" c
  WHERE c."channel" = 'hosted'
    AND NOT EXISTS (
      SELECT 1 FROM "competition_categories" k WHERE k."competition_id" = c."id"
    )
  RETURNING "id", "competition_id"
),
"inserted_fee_waves" AS (
  INSERT INTO "competition_category_fee_waves" ("category_id", "position", "amount", "ends_on")
  SELECT i."id", 0, c."fee_amount", NULL
  FROM "inserted_categories" i
  JOIN "competitions" c ON c."id" = i."competition_id"
  WHERE c."fee_amount" > 0
  RETURNING 1
)
INSERT INTO "competition_category_topics" ("category_id", "topic", "position")
SELECT i."id", t."topic", t."position"
FROM "inserted_categories" i
JOIN "competition_topics" t ON t."competition_id" = i."competition_id";
--> statement-breakpoint
UPDATE "competition_registrations" r
SET "category_id" = k."id"
FROM "competition_categories" k
JOIN "competitions" c ON c."id" = k."competition_id"
WHERE r."category_id" IS NULL
  AND r."competition_id" = c."id"
  AND c."channel" = 'hosted'
  AND (SELECT count(*) FROM "competition_categories" WHERE "competition_id" = c."id") = 1;
--> statement-breakpoint
UPDATE "teams" t
SET "category_id" = k."id"
FROM "competition_categories" k
JOIN "competitions" c ON c."id" = k."competition_id"
WHERE t."category_id" IS NULL
  AND t."competition_id" = c."id"
  AND c."channel" = 'hosted'
  AND (SELECT count(*) FROM "competition_categories" WHERE "competition_id" = c."id") = 1;
--> statement-breakpoint
UPDATE "competition_prizes" p
SET "category_id" = k."id"
FROM "competition_categories" k
JOIN "competitions" c ON c."id" = k."competition_id"
WHERE p."category_id" IS NULL
  AND p."competition_id" = c."id"
  AND c."channel" = 'hosted'
  AND (SELECT count(*) FROM "competition_categories" WHERE "competition_id" = c."id") = 1;
--> statement-breakpoint
UPDATE "finance_fee_disclosure_acknowledgements" a
SET "category_id" = k."id"
FROM "competition_categories" k
JOIN "competitions" c ON c."id" = k."competition_id"
WHERE a."category_id" IS NULL
  AND a."competition_id" = c."id"
  AND c."channel" = 'hosted'
  AND (SELECT count(*) FROM "competition_categories" WHERE "competition_id" = c."id") = 1;
