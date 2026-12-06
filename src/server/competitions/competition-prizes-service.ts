import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-prizes-service");

import { and, asc, eq, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { competitionCategories, competitionPrizes, competitions } from "@/server/db/schema";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozen,
  assertPublishedHostedHasContact,
  competitionFrozenError,
  competitionNotHostedError,
  hasActiveRegistrationsForCompetition,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { CATEGORY_NOT_FOUND_MESSAGE } from "@/server/competitions/hosted-cabang-fields";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import {
  parseCompetitionPrizesInput,
  readCompetitionPrizesCategoryId,
  type CompetitionPrizeInput,
} from "@/server/competitions/competition-prizes-core";
import {
  DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON,
  PUBLISH_LOCK_REASONS,
} from "@/lib/competitions/publish-locks";

export type CompetitionPrizeRecord = {
  id: string;
  rankLabel: string | null;
  title: string;
  description: string | null;
  cashAmount: string | null;
  isCertificate: boolean;
  sortOrder: number;
};

const selectPrizesByCategory = async (
  competitionId: string,
  categoryId: string,
  db: Database,
): Promise<CompetitionPrizeRecord[]> =>
  db
    .select({
      id: competitionPrizes.id,
      rankLabel: competitionPrizes.rankLabel,
      title: competitionPrizes.title,
      description: competitionPrizes.description,
      cashAmount: competitionPrizes.cashAmount,
      isCertificate: competitionPrizes.isCertificate,
      sortOrder: competitionPrizes.sortOrder,
    })
    .from(competitionPrizes)
    .where(
      and(
        eq(competitionPrizes.competitionId, competitionId),
        eq(competitionPrizes.categoryId, categoryId),
      ),
    )
    .orderBy(asc(competitionPrizes.sortOrder));

// The cabang a prize request names must be one of this competition's own. Absent, unknown and
// another competition's all answer the same, so the answer says nothing about other tenants.
const requireCategoryOfCompetition = async (
  competitionId: string,
  categoryId: string | null,
  db: Database,
): Promise<string> => {
  const [row] =
    categoryId === null
      ? []
      : await db
          .select({ id: competitionCategories.id })
          .from(competitionCategories)
          .where(
            and(
              eq(competitionCategories.id, categoryId),
              eq(competitionCategories.competitionId, competitionId),
            ),
          )
          .limit(1);
  if (!row) {
    throw new CompetitionError("competition_category_not_found", 404, CATEGORY_NOT_FOUND_MESSAGE, {
      fields: ["categoryId"],
    });
  }
  return row.id;
};

export type CompetitionPrizesForEditor = {
  prizes: CompetitionPrizeRecord[];
  locked: boolean;
};

// Owner/staff read of one cabang's prizes for the authoring surface. The prizes are locked once the
// competition is not a draft.
export const getCompetitionPrizesForEditor = async (
  actorUserId: string,
  competitionId: string,
  requestedCategoryId: string | null,
  db: Database = getDb(),
): Promise<CompetitionPrizesForEditor> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  assertCompetitionIsHosted(competition, competitionNotHostedError);
  const categoryId = await requireCategoryOfCompetition(competition.id, requestedCategoryId, db);
  const prizes = await selectPrizesByCategory(competition.id, categoryId, db);
  return { prizes, locked: competition.status !== "draft" };
};

// The only status guard of a prize save. It writes the competitions row only while it is a draft,
// so it takes the row lock that publish's status update waits for: a publish either commits before
// this write, which then matches nothing, or after the save commits.
const assertDraftAndHoldCompetitionRow = async (
  competitionId: string,
  db: Database,
): Promise<void> => {
  const [row] = await db
    .update(competitions)
    .set({ updatedAt: sql`now()` })
    .where(and(eq(competitions.id, competitionId), eq(competitions.status, "draft")))
    .returning({ id: competitions.id });

  if (!row) {
    throw new CompetitionError(
      "competition_prizes_locked_after_publish",
      409,
      PUBLISH_LOCK_REASONS.prizes,
    );
  }
};

// Only legacy drafts reach this: unpublish and the operator cancel both cancel every registration.
const assertNoActiveRegistrations = async (competitionId: string, db: Database): Promise<void> => {
  if (await hasActiveRegistrationsForCompetition(competitionId, db)) {
    throw new CompetitionError(
      "competition_prizes_held_by_registrations",
      409,
      DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON,
    );
  }
};

// Full replacement of one cabang's prize list on a draft competition. sort_order is assigned from
// array order. The cabang is named by categoryId in the payload.
export const setCompetitionPrizesForEditor = async (
  actorUserId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
): Promise<CompetitionPrizeRecord[]> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  assertCompetitionIsHosted(competition, competitionNotHostedError);
  const prizes: CompetitionPrizeInput[] = parseCompetitionPrizesInput(payload);
  const requestedCategoryId = readCompetitionPrizesCategoryId(payload);

  const categoryId = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competition.id);
    await assertNoPendingHostCheck(tx, competition.id);
    await assertCompetitionNotFrozen(tx, competition.id, competitionFrozenError);
    await assertPublishedHostedHasContact(tx, competition);
    // Read under the lock a cabang save takes, so a cabang dropped meanwhile is not written to.
    const ownCategoryId = await requireCategoryOfCompetition(
      competition.id,
      requestedCategoryId,
      tx,
    );
    await assertDraftAndHoldCompetitionRow(competition.id, tx);
    await assertNoActiveRegistrations(competition.id, tx);
    await tx
      .delete(competitionPrizes)
      .where(
        and(
          eq(competitionPrizes.competitionId, competition.id),
          eq(competitionPrizes.categoryId, ownCategoryId),
        ),
      );
    if (prizes.length > 0) {
      await tx.insert(competitionPrizes).values(
        prizes.map((prize, index) => ({
          competitionId: competition.id,
          categoryId: ownCategoryId,
          sortOrder: index,
          rankLabel: prize.rankLabel,
          title: prize.title,
          description: prize.description,
          cashAmount: prize.cashAmount,
          isCertificate: prize.isCertificate,
        })),
      );
    }
    return ownCategoryId;
  });

  return selectPrizesByCategory(competition.id, categoryId, db);
};
