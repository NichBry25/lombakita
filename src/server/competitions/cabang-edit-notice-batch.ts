import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/cabang-edit-notice-batch");

import { asc, and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitionCategories, pendingCabangEditNotices } from "@/server/db/schema";

// Both writers take the transaction of the edit they announce, so the pending row commits or rolls
// back together with that edit. They read the clock from `now` and never from the database, because
// the transaction of a rolled-back test freezes the database clock.

// Adds the changed field names to the pending batch of one cabang. The stored names keep their
// order and the new names follow in the order given. The first edit time of the batch stays.
export const recordCabangEditNotices = async (
  tx: Database,
  input: { competitionId: string; categoryId: string; changedFields: readonly string[] },
  now: Date = new Date(),
): Promise<void> => {
  const names = [...new Set(input.changedFields)];
  if (names.length === 0) {
    return;
  }

  await tx
    .insert(pendingCabangEditNotices)
    .values({
      categoryId: input.categoryId,
      competitionId: input.competitionId,
      changedFields: names,
      firstAt: now,
      lastEditAt: now,
    })
    .onConflictDoUpdate({
      target: pendingCabangEditNotices.categoryId,
      set: {
        changedFields: sql`${pendingCabangEditNotices.changedFields} || array(select n from unnest(excluded.changed_fields) with ordinality as incoming(n, ord) where n <> all(${pendingCabangEditNotices.changedFields}) order by ord)`,
        lastEditAt: now,
      },
    });
};

// A competition-level change reaches every cabang that is not cancelled.
export const recordCompetitionWideEditNotices = async (
  tx: Database,
  competitionId: string,
  changedFields: readonly string[],
  now: Date = new Date(),
): Promise<void> => {
  if (changedFields.length === 0) {
    return;
  }

  const cabang = await tx
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        isNull(competitionCategories.cancelledAt),
      ),
    )
    .orderBy(asc(competitionCategories.position));

  for (const row of cabang) {
    await recordCabangEditNotices(tx, { competitionId, categoryId: row.id, changedFields }, now);
  }
};
