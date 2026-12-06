import { and, eq, ne, not } from "drizzle-orm";
import { type CompetitionParticipationState } from "@/lib/competitions/competition-participation";
import { hasPaidCabang } from "@/lib/competitions/paid-competition";
import {
  getCabangParticipationSummary,
  participantEntryCountSql,
} from "@/server/competitions/competition-participation-service";
import { loadHostedCategories } from "@/server/competitions/hosted-cabang-store";
import { getDb, type Database } from "@/server/db/client";
import { competitionRegistrations } from "@/server/db/schema";
import {
  countEntriesWhereSql,
  entryHasRequestedDocumentSql,
  entryHasSucceededPaymentSql,
  registrationHasPublishedResultSql,
} from "@/server/participants/entry-status-sql";
import { closeInstantOf } from "@/server/reposts/repost-category-fields";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/cabang-dashboard-service");

export type CabangDashboardFeeWave = { position: number; amount: number; endDate: string | null };

export type CabangDashboardCard = {
  id: string;
  position: number;
  title: string;
  registrationEndAt: Date | null;
  isPaid: boolean;
  feeWaves: CabangDashboardFeeWave[];
  participationState: CompetitionParticipationState;
  entrantCount: number;
  unpaidCount: number | null;
  missingDocumentCount: number;
  resultPublishedCount: number;
};

type CabangCounts = {
  entrantCount: number;
  unpaidCount: number;
  missingDocumentCount: number;
  resultPublishedCount: number;
};

const NO_ENTRIES: CabangCounts = {
  entrantCount: 0,
  unpaidCount: 0,
  missingDocumentCount: 0,
  resultPublishedCount: 0,
};

const loadCountsByCabang = async (
  competitionId: string,
  db: Database,
): Promise<Map<string, CabangCounts>> => {
  const rows = await db
    .select({
      categoryId: competitionRegistrations.categoryId,
      entrantCount: participantEntryCountSql,
      unpaidCount: countEntriesWhereSql(not(entryHasSucceededPaymentSql())),
      missingDocumentCount: countEntriesWhereSql(entryHasRequestedDocumentSql()),
      resultPublishedCount: countEntriesWhereSql(registrationHasPublishedResultSql()),
    })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    )
    .groupBy(competitionRegistrations.categoryId);

  const countsByCabang = new Map<string, CabangCounts>();
  for (const { categoryId, ...counts } of rows) {
    if (categoryId !== null) countsByCabang.set(categoryId, counts);
  }
  return countsByCabang;
};

export const listCabangDashboardCards = async (
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<CabangDashboardCard[]> => {
  const categories = await loadHostedCategories(db, competitionId);
  const countsByCabang = await loadCountsByCabang(competitionId, db);

  const cards: CabangDashboardCard[] = [];
  for (const cabang of categories) {
    const summary = await getCabangParticipationSummary(competitionId, cabang.id, db, now);
    const counts = countsByCabang.get(cabang.id) ?? NO_ENTRIES;
    const isPaid = hasPaidCabang([cabang]);
    cards.push({
      id: cabang.id,
      position: cabang.position,
      title: cabang.title,
      registrationEndAt: cabang.registrationEnd ? closeInstantOf(cabang.registrationEnd) : null,
      isPaid,
      feeWaves: cabang.feeWaves.map((wave, position) => ({
        position,
        amount: wave.amount,
        endDate: wave.endsOn,
      })),
      participationState: summary?.state ?? "not_configured",
      entrantCount: counts.entrantCount,
      unpaidCount: isPaid ? counts.unpaidCount : null,
      missingDocumentCount: counts.missingDocumentCount,
      resultPublishedCount: counts.resultPublishedCount,
    });
  }
  return cards;
};
