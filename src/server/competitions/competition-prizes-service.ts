import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-prizes-service");

import { and, asc, eq, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { competitionCategories, competitionPrizes, competitions } from "@/server/db/schema";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozen,
  assertPublicFieldsUnchangedByRemovedHost,
  assertPublishedHostedHasContact,
  competitionFrozenError,
  competitionNotHostedError,
  hasActiveRegistrationsForCompetition,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { recordCabangEditNotices } from "@/server/competitions/cabang-edit-notice-batch";
import {
  readSeenEditedAt,
  saveUnlessColleagueChangedPart,
  type CompetitionPartSave,
} from "@/server/competitions/competition-part-edits";
import { planPrizeCorrections } from "@/server/competitions/competition-prize-corrections";
import { CATEGORY_NOT_FOUND_MESSAGE } from "@/server/competitions/hosted-cabang-fields";
import { holdCompetitionRow } from "@/server/competitions/hosted-cabang-service";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import {
  parseCompetitionPrizesInput,
  readCompetitionPrizesCategoryId,
  type CompetitionPrizeInput,
} from "@/server/competitions/competition-prizes-core";
import {
  DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON,
  PRIZE_CORRECTIONS_ONLY_REASON,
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
  correctionsOnly: boolean;
};

// Owner/staff read of one cabang's prizes for the authoring surface. The prizes are locked once the
// competition is not a draft, and a published competition still takes corrections.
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
  return {
    prizes,
    locked: competition.status !== "draft",
    correctionsOnly: competition.status === "published",
  };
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

// A published prize list is never replaced, so a prize keeps its id and a registrant-visible prize
// cannot be dropped by a save. Answers whether anything was written.
const correctPublishedPrizes = async (
  tx: Database,
  actorUserId: string,
  competitionId: string,
  categoryId: string,
  requested: readonly CompetitionPrizeInput[],
): Promise<boolean> => {
  await holdCompetitionRow(tx, competitionId, "published");
  const stored = await selectPrizesByCategory(competitionId, categoryId, tx);
  const plan = planPrizeCorrections(stored, requested);
  if (plan === null) {
    throw new CompetitionError(
      "competition_prizes_locked_after_publish",
      409,
      PRIZE_CORRECTIONS_ONLY_REASON,
    );
  }
  if (plan.updates.length === 0 && plan.additions.length === 0) return false;

  await assertPublicFieldsUnchangedByRemovedHost(actorUserId, ["prizes"], tx);
  for (const update of plan.updates) {
    await tx
      .update(competitionPrizes)
      .set({ title: update.title, cashAmount: update.cashAmount, updatedAt: sql`now()` })
      .where(
        and(
          eq(competitionPrizes.id, update.id),
          eq(competitionPrizes.competitionId, competitionId),
          eq(competitionPrizes.categoryId, categoryId),
        ),
      );
  }
  if (plan.additions.length > 0) {
    const highestSortOrder = Math.max(-1, ...stored.map((prize) => prize.sortOrder));
    await tx.insert(competitionPrizes).values(
      plan.additions.map((prize, position) => ({
        competitionId,
        categoryId,
        sortOrder: highestSortOrder + 1 + position,
        rankLabel: prize.rankLabel,
        title: prize.title,
        description: prize.description,
        cashAmount: prize.cashAmount,
        isCertificate: prize.isCertificate,
      })),
    );
  }
  await recordCabangEditNotices(tx, { competitionId, categoryId, changedFields: ["prizes"] });
  return true;
};

const toComparablePrize = (prize: CompetitionPrizeRecord) => [
  prize.rankLabel,
  prize.title,
  prize.description,
  prize.cashAmount,
  prize.isCertificate,
];

// Both lists are read from the database, so an amount compares in the form the column stores it.
const prizeListsMatch = (
  before: CompetitionPrizeRecord[],
  after: CompetitionPrizeRecord[],
): boolean => {
  const beforeKey = JSON.stringify(before.map(toComparablePrize));
  const afterKey = JSON.stringify(after.map(toComparablePrize));
  return beforeKey === afterKey;
};

/** Replaces the prize list of a draft's cabang and answers whether the list differs now. */
const replaceDraftPrizes = async (
  tx: Database,
  competitionId: string,
  categoryId: string,
  prizes: readonly CompetitionPrizeInput[],
): Promise<boolean> => {
  await assertDraftAndHoldCompetitionRow(competitionId, tx);
  await assertNoActiveRegistrations(competitionId, tx);
  const before = await selectPrizesByCategory(competitionId, categoryId, tx);
  await tx
    .delete(competitionPrizes)
    .where(
      and(
        eq(competitionPrizes.competitionId, competitionId),
        eq(competitionPrizes.categoryId, categoryId),
      ),
    );
  if (prizes.length > 0) {
    await tx.insert(competitionPrizes).values(
      prizes.map((prize, index) => ({
        competitionId,
        categoryId,
        sortOrder: index,
        rankLabel: prize.rankLabel,
        title: prize.title,
        description: prize.description,
        cashAmount: prize.cashAmount,
        isCertificate: prize.isCertificate,
      })),
    );
  }
  const after = await selectPrizesByCategory(competitionId, categoryId, tx);
  return !prizeListsMatch(before, after);
};

// Full replacement of one cabang's prize list on a draft competition, and a guarded in-place
// correction on a published one. sort_order is assigned from array order on a draft. The cabang is
// named by categoryId in the payload.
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
  const seenEditedAt = readSeenEditedAt(payload);

  const categoryId = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competition.id);
    // Read under the lock a cabang save takes, so a cabang dropped meanwhile is not written to.
    const ownCategoryId = await requireCategoryOfCompetition(
      competition.id,
      requestedCategoryId,
      tx,
    );
    const partSave: CompetitionPartSave = {
      competitionId: competition.id,
      part: "prizes",
      scopeId: ownCategoryId,
      actorUserId,
      seenEditedAt,
    };
    return saveUnlessColleagueChangedPart(tx, partSave, async () => {
      await assertNoPendingHostCheck(tx, competition.id);
      await assertCompetitionNotFrozen(tx, competition.id, competitionFrozenError);
      await assertPublishedHostedHasContact(tx, competition);
      const changedThePart =
        competition.status === "published"
          ? await correctPublishedPrizes(tx, actorUserId, competition.id, ownCategoryId, prizes)
          : await replaceDraftPrizes(tx, competition.id, ownCategoryId, prizes);
      return { result: ownCategoryId, changedThePart };
    });
  });

  return selectPrizesByCategory(competition.id, categoryId, db);
};
