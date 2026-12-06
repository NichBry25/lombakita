-- The data half of the contract of hosted cabang. For every hosted competition, deleted ones
-- included, it does again what 0102 did: a competition with no cabang gets one, the single cabang
-- of a competition gets again every setting that has a competition column, and every team,
-- registration, prize and fee acknowledgement with no cabang gets its competition's single cabang.
-- It then refuses while a registration, team or prize of a hosted competition has no cabang, so
-- the next migration can make category_id required. Running it again changes nothing.
--
-- The repost completeness triggers of the cabang tables are deferred, and the next migration alters
-- competition_categories in the same transaction, which Postgres refuses while a trigger event on
-- that table is pending. So every constraint from here on is checked at its own statement.
--
-- Teams are attached before registrations, so a team registration never points at a cabang other
-- than its team's under the key the next migration adds.
SET CONSTRAINTS ALL IMMEDIATE;
--> statement-breakpoint
INSERT INTO "competition_categories" ("competition_id", "position", "title")
SELECT c."id", 0, c."title"
FROM "competitions" c
WHERE c."channel" = 'hosted'
  AND NOT EXISTS (
    SELECT 1 FROM "competition_categories" k WHERE k."competition_id" = c."id"
  );
--> statement-breakpoint
UPDATE "competition_categories" k
SET
  "title" = c."title",
  "registration_end_at" = c."registration_end_at",
  "registration_end_has_time" = CASE WHEN c."registration_end_at" IS NOT NULL THEN true END,
  "submission_deadline_at" = c."event_end_at",
  "submission_deadline_has_time" = CASE WHEN c."event_end_at" IS NOT NULL THEN true END,
  "audience" = CASE WHEN cardinality(c."audience") > 0 THEN c."audience" END,
  "mode" = c."mode",
  "min_team_size" = CASE WHEN c."mode" IN ('team', 'both') THEN c."min_team_size" END,
  "max_team_size" = CASE WHEN c."mode" IN ('team', 'both') THEN c."max_team_size" END,
  "fee_state" = CASE
    WHEN c."fee_amount" IS NULL OR c."fee_amount" = 0 THEN 'free'::"repost_fee_state"
    ELSE 'stated'::"repost_fee_state"
  END,
  "fee_basis" = NULL,
  "minimum_participant_entries" = c."minimum_participant_entries",
  "participation_confirmed_at" = c."participation_confirmed_at",
  "cancelled_at" = CASE
    WHEN c."cancellation_reason" = 'insufficient_participants' THEN c."cancelled_at"
  END,
  "cancellation_reason" = CASE
    WHEN c."cancellation_reason" = 'insufficient_participants' THEN c."cancellation_reason"
  END,
  "result_announcement_at" = c."result_announcement_at"
FROM "competitions" c
WHERE k."competition_id" = c."id"
  AND c."channel" = 'hosted'
  AND (SELECT count(*) FROM "competition_categories" WHERE "competition_id" = c."id") = 1;
--> statement-breakpoint
DELETE FROM "competition_category_fee_waves" w
USING "competition_categories" k, "competitions" c
WHERE w."category_id" = k."id"
  AND k."competition_id" = c."id"
  AND c."channel" = 'hosted'
  AND (SELECT count(*) FROM "competition_categories" WHERE "competition_id" = c."id") = 1;
--> statement-breakpoint
INSERT INTO "competition_category_fee_waves" ("category_id", "position", "amount", "ends_on")
SELECT k."id", 0, c."fee_amount", NULL
FROM "competition_categories" k
JOIN "competitions" c ON c."id" = k."competition_id"
WHERE c."channel" = 'hosted'
  AND c."fee_amount" > 0
  AND (SELECT count(*) FROM "competition_categories" WHERE "competition_id" = c."id") = 1;
--> statement-breakpoint
DELETE FROM "competition_category_topics" t
USING "competition_categories" k, "competitions" c
WHERE t."category_id" = k."id"
  AND k."competition_id" = c."id"
  AND c."channel" = 'hosted'
  AND (SELECT count(*) FROM "competition_categories" WHERE "competition_id" = c."id") = 1;
--> statement-breakpoint
INSERT INTO "competition_category_topics" ("category_id", "topic", "position")
SELECT k."id", t."topic", t."position"
FROM "competition_categories" k
JOIN "competitions" c ON c."id" = k."competition_id"
JOIN "competition_topics" t ON t."competition_id" = c."id"
WHERE c."channel" = 'hosted'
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
UPDATE "competition_registrations" r
SET "category_id" = k."id"
FROM "competition_categories" k
JOIN "competitions" c ON c."id" = k."competition_id"
WHERE r."category_id" IS NULL
  AND r."competition_id" = c."id"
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
--> statement-breakpoint
DO $$
DECLARE
  rows_without_cabang bigint;
BEGIN
  SELECT
    (SELECT count(*) FROM "competition_registrations" r
      JOIN "competitions" c ON c."id" = r."competition_id"
      WHERE c."channel" = 'hosted' AND r."category_id" IS NULL)
    + (SELECT count(*) FROM "teams" t
      JOIN "competitions" c ON c."id" = t."competition_id"
      WHERE c."channel" = 'hosted' AND t."category_id" IS NULL)
    + (SELECT count(*) FROM "competition_prizes" p
      JOIN "competitions" c ON c."id" = p."competition_id"
      WHERE c."channel" = 'hosted' AND p."category_id" IS NULL)
  INTO rows_without_cabang;
  IF rows_without_cabang <> 0 THEN
    RAISE EXCEPTION 'hosted cabang contract: a registration, team or prize of a hosted competition has no cabang';
  END IF;
END
$$;
