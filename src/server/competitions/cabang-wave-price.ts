import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/cabang-wave-price");

import { and, eq } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitionCategories, competitionCategoryFeeWaves } from "@/server/db/schema";
import { waveInForcePositionSql, wibDateOfInstantSql } from "@/server/reposts/repost-public-sql";

/** What a cabang charges at an instant: the amount of its wave in force on the WIB date of `at`, or null when it charges nothing. */
export const loadCabangWavePriceAt = async (
  db: Pick<Database, "select">,
  competitionId: string,
  categoryId: string,
  at: Date,
): Promise<number | null> => {
  const [wave] = await db
    .select({ amount: competitionCategoryFeeWaves.amount })
    .from(competitionCategoryFeeWaves)
    .innerJoin(
      competitionCategories,
      eq(competitionCategories.id, competitionCategoryFeeWaves.categoryId),
    )
    .where(
      and(
        eq(competitionCategories.id, categoryId),
        eq(competitionCategories.competitionId, competitionId),
        eq(
          competitionCategoryFeeWaves.position,
          waveInForcePositionSql(competitionCategories.id, wibDateOfInstantSql(at)),
        ),
      ),
    )
    .limit(1);
  return wave?.amount ?? null;
};
