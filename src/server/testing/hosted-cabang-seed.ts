import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitionCategories, competitions } from "@/server/db/schema";

type SeedDb = Pick<Database, "execute" | "select">;

// Test-only. Plants the single cabang that migration 0102 gives a hosted competition (DEC-0328).
export const plantCabangFromCompetition = async (
  db: SeedDb,
  competitionId: string,
): Promise<string> => {
  await db.execute(sql`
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
  WHERE c."channel" = 'hosted' AND c."id" = ${competitionId}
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
`);
  const [firstCabang] = await db
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        eq(competitionCategories.position, 0),
      ),
    );
  if (!firstCabang) {
    throw new Error(`no cabang at position 0 for competition ${competitionId}`);
  }
  return firstCabang.id;
};

// Test-only. Copies again onto the single cabang every setting that migration 0102 copies, for a
// test that changes one of them on the competition after the plant.
export const copyCompetitionSettingsToCabang = async (
  db: SeedDb,
  competitionId: string,
): Promise<void> => {
  const [cabangCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(competitionCategories)
    .innerJoin(competitions, eq(competitions.id, competitionCategories.competitionId))
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        eq(competitions.channel, "hosted"),
      ),
    );
  const count = cabangCount?.count ?? 0;
  if (count !== 1) {
    throw new Error(`expected one cabang for competition ${competitionId}, found ${count}`);
  }
  await db.execute(sql`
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
  AND c."id" = ${competitionId}
`);
  await db.execute(sql`
DELETE FROM "competition_category_fee_waves" w
USING "competition_categories" k
WHERE w."category_id" = k."id"
  AND k."competition_id" = ${competitionId}
`);
  await db.execute(sql`
INSERT INTO "competition_category_fee_waves" ("category_id", "position", "amount", "ends_on")
SELECT k."id", 0, c."fee_amount", NULL
FROM "competition_categories" k
JOIN "competitions" c ON c."id" = k."competition_id"
WHERE c."channel" = 'hosted'
  AND c."fee_amount" > 0
  AND c."id" = ${competitionId}
`);
  await db.execute(sql`
DELETE FROM "competition_category_topics" t
USING "competition_categories" k
WHERE t."category_id" = k."id"
  AND k."competition_id" = ${competitionId}
`);
  await db.execute(sql`
INSERT INTO "competition_category_topics" ("category_id", "topic", "position")
SELECT k."id", t."topic", t."position"
FROM "competition_categories" k
JOIN "competition_topics" t ON t."competition_id" = k."competition_id"
WHERE k."competition_id" = ${competitionId}
`);
};
