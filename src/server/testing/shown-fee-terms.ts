import { eq } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitionCategories, competitionCategoryFeeWaves } from "@/server/db/schema";
import { resolveFeeRule } from "@/server/finance/fee-rule-service";

// Test-only. What the consent screen shows at a paid publish: the id of the fee rule in force
// for the institution and every wave stored for the competition. A free competition has no waves,
// and a missing rule is sent as an id that no rule holds, which a free publish never compares.
export const shownFeeTermsOf = async (
  db: Database,
  institutionId: string,
  competitionId: string,
): Promise<{
  feeRuleId: string;
  shownWaves: Array<{
    categoryId: string;
    wavePosition: number;
    amount: number;
    endsOn: string | null;
  }>;
}> => {
  const rule = await resolveFeeRule(institutionId, new Date(), db);
  const shownWaves = await db
    .select({
      categoryId: competitionCategories.id,
      wavePosition: competitionCategoryFeeWaves.position,
      amount: competitionCategoryFeeWaves.amount,
      endsOn: competitionCategoryFeeWaves.endsOn,
    })
    .from(competitionCategoryFeeWaves)
    .innerJoin(
      competitionCategories,
      eq(competitionCategoryFeeWaves.categoryId, competitionCategories.id),
    )
    .where(eq(competitionCategories.competitionId, competitionId));
  return { feeRuleId: rule?.id ?? "no-fee-rule-in-force", shownWaves };
};
