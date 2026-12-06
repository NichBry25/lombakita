import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/cabang-wave-price");

import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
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

export type CabangPriceNow = { amount: number; rise: { amount: number; on: string } | null };

/**
 * What a cabang charges at an instant and when that price rises: the wave in force on the WIB date
 * of `at`, and the next wave's amount from the day after that wave's end date. Null when the cabang
 * charges nothing or is not of that competition.
 */
export const loadCabangPriceNow = async (
  db: Pick<Database, "select">,
  competitionId: string,
  categoryId: string,
  at: Date,
): Promise<CabangPriceNow | null> => {
  const nextWave = alias(competitionCategoryFeeWaves, "next_wave");
  const [row] = await db
    .select({
      amount: competitionCategoryFeeWaves.amount,
      endsOn: competitionCategoryFeeWaves.endsOn,
      nextAmount: nextWave.amount,
      riseOn: sql<string | null>`(${competitionCategoryFeeWaves.endsOn} + 1)::text`,
    })
    .from(competitionCategoryFeeWaves)
    .innerJoin(
      competitionCategories,
      eq(competitionCategories.id, competitionCategoryFeeWaves.categoryId),
    )
    .leftJoin(
      nextWave,
      and(
        eq(nextWave.categoryId, competitionCategoryFeeWaves.categoryId),
        eq(nextWave.position, sql`${competitionCategoryFeeWaves.position} + 1`),
      ),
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
  if (!row) return null;
  if (row.endsOn === null || row.nextAmount === null || row.riseOn === null) {
    return { amount: row.amount, rise: null };
  }
  return { amount: row.amount, rise: { amount: row.nextAmount, on: row.riseOn } };
};
