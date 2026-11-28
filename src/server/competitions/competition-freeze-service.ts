import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-freeze-service");

import { and, eq, gt, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import { competitionReports, competitions, institutions } from "@/server/db/schema";
import { assertCompetitionAccess } from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { extendRunningManualPaymentDeadlines } from "@/server/finance/payment-deadline-extension";
import {
  COMPETITION_FREEZE_LIFTED_EVENT,
  CompetitionFreezeError,
  liftNeedsDateCheck,
  parseFreezeInput,
  parseLiftInput,
} from "@/server/competitions/competition-freeze-core";
import {
  COMPETITION_FROZEN_EVENT,
  CompetitionReportError,
} from "@/server/competitions/competition-report-core";
import {
  assertOperatorHasNoInstitutionRelationship,
  OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
} from "@/server/institution-verification/operator-institution-conflict";
import {
  recordOperatorAuditEntry,
  resolvePlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import type { CompetitionFreezeNoticePayload } from "@/server/async/contracts";
import {
  enqueueCompetitionFreezeNotice,
  enqueueCompetitionSearchSync,
} from "@/server/async/enqueue";
import { logger } from "@/lib/logger";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// Fire-and-forget after the commit, as the sibling staff actions do: an enqueue failure is logged
// and never undoes a freeze or a lift that has already committed.
const dispatchFreezeEffects = (
  competitionId: string,
  notices: CompetitionFreezeNoticePayload[],
): void => {
  enqueueCompetitionSearchSync({ competitionId, action: "upsert" }).catch((error) => {
    logger.error("competition.search-sync.enqueue-failed", {
      competitionId,
      action: "upsert",
      error: errorMessageOf(error),
    });
  });

  for (const notice of notices) {
    enqueueCompetitionFreezeNotice(notice).catch((error) => {
      logger.warn("competition.freeze-notice.enqueue-failed", {
        competitionId,
        kind: notice.kind,
        audience: notice.audience,
        error: errorMessageOf(error),
      });
    });
  }
};

const readCompetitionForFreeze = async (tx: TransactionClient, competitionId: string) => {
  const [competition] = await tx
    .select({
      institutionId: competitions.institutionId,
      status: competitions.status,
      cancelledAt: competitions.cancelledAt,
      deletedAt: competitions.deletedAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) {
    throw new CompetitionFreezeError("competition_not_found", 404, "Competition not found");
  }

  return competition;
};

const notFreezableError = (): CompetitionFreezeError =>
  new CompetitionFreezeError(
    "competition_not_freezable",
    409,
    "Only a published competition that is not cancelled or deleted can be frozen",
  );

const assertCompetitionIsFreezable = (competition: {
  status: string;
  cancelledAt: Date | null;
  deletedAt: Date | null;
}): void => {
  if (competition.status !== "published") throw notFreezableError();
  if (competition.cancelledAt !== null) throw notFreezableError();
  if (competition.deletedAt !== null) throw notFreezableError();
};

const markCompetitionFrozen = async (
  tx: TransactionClient,
  competitionId: string,
  freeze: { actorUserId: string; note: string; now: Date },
): Promise<void> => {
  const [frozenRow] = await tx
    .update(competitions)
    .set({
      frozenAt: freeze.now,
      frozenReason: freeze.note,
      frozenByUserId: freeze.actorUserId,
      updatedAt: freeze.now,
    })
    .where(
      and(
        eq(competitions.id, competitionId),
        eq(competitions.status, "published"),
        isNull(competitions.cancelledAt),
        isNull(competitions.deletedAt),
        isNull(competitions.frozenAt),
      ),
    )
    .returning({ id: competitions.id });

  if (!frozenRow) {
    throw new CompetitionFreezeError(
      "competition_already_frozen",
      409,
      "This competition is already frozen",
    );
  }
};

const actionOpenReports = async (
  tx: TransactionClient,
  competitionId: string,
  decision: {
    reportIds: string[];
    guidelineItem: string;
    note: string;
    actorUserId: string;
    now: Date;
  },
): Promise<string[]> => {
  const actionedRows = await tx
    .update(competitionReports)
    .set({
      status: "actioned",
      guidelineItem: decision.guidelineItem,
      handlingNote: decision.note,
      handledByUserId: decision.actorUserId,
      handledAt: decision.now,
    })
    .where(
      and(
        eq(competitionReports.competitionId, competitionId),
        inArray(competitionReports.id, decision.reportIds),
        eq(competitionReports.status, "open"),
      ),
    )
    .returning({ id: competitionReports.id });

  if (actionedRows.length === 0) {
    throw new CompetitionReportError(
      "report_nothing_open",
      409,
      "None of the given reports of this competition is still open",
    );
  }

  return actionedRows.map((row) => row.id);
};

/**
 * Staff freeze a published competition for the open reports they saw. Takes the participation lock
 * first, so the freeze is ordered against every path that takes the same lock. A freeze that
 * actions no report rolls back, so a competition is never frozen without a report behind it.
 */
export const freezeCompetition = async (
  actorUserId: string,
  competitionId: string,
  input: { reportIds: unknown; guidelineItem: unknown; note: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ competitionId: string; frozenAt: Date; actionedReportIds: string[] }> => {
  const { reportIds, guidelineItem, note } = parseFreezeInput(input);

  const actionedReportIds = await db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, actorUserId);

    await acquireCompetitionParticipationLock(tx, competitionId);

    const competition = await readCompetitionForFreeze(tx, competitionId);

    await assertOperatorHasNoInstitutionRelationship(
      tx,
      actor,
      competition.institutionId,
      OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
    );

    assertCompetitionIsFreezable(competition);

    await markCompetitionFrozen(tx, competitionId, { actorUserId, note, now });

    const actionedIds = await actionOpenReports(tx, competitionId, {
      reportIds,
      guidelineItem,
      note,
      actorUserId,
      now,
    });

    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId: competition.institutionId,
      eventType: COMPETITION_FROZEN_EVENT,
      reason: note,
      metadata: { competitionId, guidelineItem, reportIds: actionedIds },
    });

    return actionedIds;
  });

  const epoch = now.getTime();
  dispatchFreezeEffects(competitionId, [
    { competitionId, kind: "frozen", audience: "organizer", guidelineItem, note, epoch },
    { competitionId, kind: "frozen", audience: "participants", epoch },
  ]);

  return { competitionId, frozenAt: now, actionedReportIds };
};

const readFrozenCompetitionWithWorkspace = async (tx: TransactionClient, competitionId: string) => {
  const [competition] = await tx
    .select({
      institutionId: competitions.institutionId,
      frozenAt: competitions.frozenAt,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
      participantConfirmationAt: competitions.participantConfirmationAt,
      workspaceSuspendedAt: institutions.suspendedAt,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) {
    throw new CompetitionFreezeError("competition_not_found", 404, "Competition not found");
  }

  return competition;
};

const notFrozenError = (): CompetitionFreezeError =>
  new CompetitionFreezeError("competition_not_frozen", 409, "This competition is not frozen");

/**
 * Staff lift a freeze. The competition returns at once, unless its registration close fell inside
 * the freeze while the event start and the participant confirmation moment are still ahead: then
 * it waits off the list, closed to new registrations, until the organizer moves the close and
 * presses Tampilkan lagi. Each running manual payment deadline moves later by the length of the
 * freeze. Refused while the workspace is suspended, because a lift would reopen transfers to the
 * account of a workspace staff suspended.
 */
export const liftCompetitionFreeze = async (
  actorUserId: string,
  competitionId: string,
  input: { note: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ competitionId: string; dateCheckRequired: boolean }> => {
  const { note } = parseLiftInput(input);

  const dateCheckRequired = await db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, actorUserId);

    await acquireCompetitionParticipationLock(tx, competitionId);

    const competition = await readFrozenCompetitionWithWorkspace(tx, competitionId);

    await assertOperatorHasNoInstitutionRelationship(
      tx,
      actor,
      competition.institutionId,
      OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
    );

    const { frozenAt } = competition;
    if (frozenAt === null) throw notFrozenError();

    if (competition.workspaceSuspendedAt !== null) {
      throw new CompetitionFreezeError(
        "freeze_lift_workspace_suspended",
        409,
        "The competition's workspace is suspended. Reinstate it first, or cancel the competition for fraud",
      );
    }

    const needsDateCheck = liftNeedsDateCheck({ ...competition, frozenAt }, now);

    // date_check_required_at is left out of the SET unless this lift sets it: a competition that was
    // already waiting before the freeze must stay waiting, and writing null here would release it.
    const [liftedRow] = await tx
      .update(competitions)
      .set({
        frozenAt: null,
        frozenReason: null,
        frozenByUserId: null,
        updatedAt: now,
        ...(needsDateCheck ? { dateCheckRequiredAt: now } : {}),
      })
      .where(and(eq(competitions.id, competitionId), eq(competitions.frozenAt, frozenAt)))
      .returning({ id: competitions.id });

    if (!liftedRow) throw notFrozenError();

    const paymentsExtended = await extendRunningManualPaymentDeadlines(
      tx,
      competitionId,
      frozenAt,
      now,
    );

    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId: competition.institutionId,
      eventType: COMPETITION_FREEZE_LIFTED_EVENT,
      reason: note,
      metadata: {
        competitionId,
        frozenAt: frozenAt.toISOString(),
        liftedAt: now.toISOString(),
        dateCheckRequired: needsDateCheck,
        paymentsExtended,
      },
    });

    return needsDateCheck;
  });

  const epoch = now.getTime();
  dispatchFreezeEffects(competitionId, [
    { competitionId, kind: "lifted", audience: "organizer", note, dateCheckRequired, epoch },
    { competitionId, kind: "lifted", audience: "participants", dateCheckRequired, epoch },
  ]);

  return { competitionId, dateCheckRequired };
};

const refusalForCompetitionNotShownAgain = async (
  db: Database,
  competitionId: string,
): Promise<CompetitionError> => {
  const [row] = await db
    .select({
      dateCheckRequiredAt: competitions.dateCheckRequiredAt,
      frozenAt: competitions.frozenAt,
      status: competitions.status,
      cancelledAt: competitions.cancelledAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  const waitingForDateCheck =
    row !== undefined &&
    row.dateCheckRequiredAt !== null &&
    row.frozenAt === null &&
    row.status === "published" &&
    row.cancelledAt === null;

  if (!waitingForDateCheck) {
    return new CompetitionError(
      "competition_not_waiting_for_date_check",
      409,
      "This competition is not waiting to be shown again",
    );
  }

  return new CompetitionError(
    "competition_dates_still_passed",
    422,
    "The registration close has passed. Move it later before showing the competition again",
  );
};

// The last two date arms let a competition whose registration close can no longer move leave the
// waiting state, as a lift returns such a competition at once. No audit row, as publish writes none.
export const showCompetitionAgain = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ competitionId: string }> => {
  await assertCompetitionAccess(actorUserId, competitionId, "member", db);

  const [shownRow] = await db
    .update(competitions)
    .set({ dateCheckRequiredAt: null, updatedAt: now })
    .where(
      and(
        eq(competitions.id, competitionId),
        isNotNull(competitions.dateCheckRequiredAt),
        isNull(competitions.frozenAt),
        eq(competitions.status, "published"),
        isNull(competitions.cancelledAt),
        or(
          gt(competitions.registrationEndAt, now),
          lte(competitions.eventStartAt, now),
          lte(competitions.participantConfirmationAt, now),
        ),
      ),
    )
    .returning({ id: competitions.id });

  if (!shownRow) throw await refusalForCompetitionNotShownAgain(db, competitionId);

  enqueueCompetitionSearchSync({ competitionId, action: "upsert" }).catch((error) => {
    logger.error("competition.search-sync.enqueue-failed", {
      competitionId,
      action: "upsert",
      error: errorMessageOf(error),
    });
  });

  return { competitionId };
};
