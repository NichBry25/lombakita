import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-freeze-service");

import { and, eq, gt, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionReports,
  competitions,
  institutions,
} from "@/server/db/schema";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { cancelActiveRegistrationsOfCancelledCompetition } from "@/server/competitions/competition-participation-service";
import { hasCompetitionPaymentInFlight } from "@/server/finance/paid-registration";
import { extendRunningManualPaymentDeadlines } from "@/server/finance/payment-deadline-extension";
import {
  COMPETITION_CANCELLED_FOR_FRAUD_EVENT,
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
  isLiveCompetitionOfInstitution,
  lockInstitutionCompetitionsForPlaceCheck,
} from "@/server/institution-members/live-place";
import { markInstitutionSuspended } from "@/server/moderation/moderation-service";
import { MODERATION_EVENT } from "@/server/moderation/moderation-core";
import {
  recordOperatorAuditEntry,
  resolvePlatformOpsActor,
  type ResolvedPlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import { disbandEveryTeamOfCompetition } from "@/server/teams/team-service";
import type { CompetitionFreezeNoticePayload } from "@/server/async/contracts";
import {
  enqueueCompetitionCancelled,
  enqueueCompetitionFreezeNotice,
  enqueueCompetitionSearchSync,
} from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { FRAUD_CANCELLATION_REASON } from "@/lib/competitions/competition-participation";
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
  finishAfterResponse(
    enqueueCompetitionSearchSync({ competitionId, action: "upsert" }).catch((error) => {
      logger.error("competition.search-sync.enqueue-failed", {
        competitionId,
        action: "upsert",
        error: errorMessageOf(error),
      });
    }),
  );

  for (const notice of notices) {
    finishAfterResponse(
      enqueueCompetitionFreezeNotice(notice).catch((error) => {
        logger.warn("competition.freeze-notice.enqueue-failed", {
          competitionId,
          kind: notice.kind,
          audience: notice.audience,
          error: errorMessageOf(error),
        });
      }),
    );
  }
};

const refuseNotHosted = (code: "competition_not_hosted", message: string): CompetitionFreezeError =>
  new CompetitionFreezeError(code, 409, message);

const readCompetitionForFreeze = async (tx: TransactionClient, competitionId: string) => {
  const [competition] = await tx
    .select({
      institutionId: competitions.institutionId,
      channel: competitions.channel,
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
    assertCompetitionIsHosted(competition, refuseNotHosted);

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

    if (actionedIds.length === 0) {
      throw new CompetitionReportError(
        "report_nothing_open",
        409,
        "None of the given reports of this competition is still open",
      );
    }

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
      channel: competitions.channel,
      frozenAt: competitions.frozenAt,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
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

const readOpenCabangCloses = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<(Date | null)[]> => {
  const rows = await tx
    .select({ registrationEndAt: competitionCategories.registrationEndAt })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        isNull(competitionCategories.cancelledAt),
      ),
    );

  return rows.map((row) => row.registrationEndAt);
};

const notFrozenError = (): CompetitionFreezeError =>
  new CompetitionFreezeError("competition_not_frozen", 409, "This competition is not frozen");

/**
 * Staff lift a freeze. The competition returns at once, unless its registration close fell inside
 * the freeze while the event start is still ahead: then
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
    assertCompetitionIsHosted(competition, refuseNotHosted);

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

    const cabangRegistrationEndAts = await readOpenCabangCloses(tx, competitionId);
    const needsDateCheck = liftNeedsDateCheck(
      { ...competition, frozenAt, cabangRegistrationEndAts },
      now,
    );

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

    const extendedPaymentIds = await extendRunningManualPaymentDeadlines(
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
        paymentsExtended: extendedPaymentIds.length,
        paymentIdsExtended: extendedPaymentIds,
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

// The last date arm lets a competition whose event has started leave the waiting state, as a lift
// returns such a competition at once. No audit row, as publish writes none.
export const showCompetitionAgain = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ competitionId: string }> => {
  const { competition } = await assertCompetitionAccess(actorUserId, competitionId, "member", db);
  assertCompetitionIsHosted(competition, refuseNotHosted);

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
        or(gt(competitions.registrationEndAt, now), lte(competitions.eventStartAt, now)),
      ),
    )
    .returning({ id: competitions.id });

  if (!shownRow) throw await refusalForCompetitionNotShownAgain(db, competitionId);

  finishAfterResponse(
    enqueueCompetitionSearchSync({ competitionId, action: "upsert" }).catch((error) => {
      logger.error("competition.search-sync.enqueue-failed", {
        competitionId,
        action: "upsert",
        error: errorMessageOf(error),
      });
    }),
  );

  return { competitionId };
};

const fraudCancelRetryError = (): CompetitionFreezeError =>
  new CompetitionFreezeError(
    "fraud_cancel_retry",
    409,
    "The workspace's competitions changed while the cancellation took its locks. Try again",
  );

const readInstitutionAndChannelOfCompetition = async (
  tx: TransactionClient,
  competitionId: string,
) => {
  const [competition] = await tx
    .select({ institutionId: competitions.institutionId, channel: competitions.channel })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) {
    throw new CompetitionFreezeError("competition_not_found", 404, "Competition not found");
  }

  return competition;
};

const readCompetitionForFraudCancel = async (tx: TransactionClient, competitionId: string) => {
  const [competition] = await tx
    .select({
      frozenAt: competitions.frozenAt,
      participationConfirmedAt: competitions.participationConfirmedAt,
    })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) {
    throw new CompetitionFreezeError("competition_not_found", 404, "Competition not found");
  }

  return competition;
};

const markCompetitionCancelledForFraud = async (
  tx: TransactionClient,
  competitionId: string,
  now: Date,
): Promise<void> => {
  const [cancelledRow] = await tx
    .update(competitions)
    .set({
      cancelledAt: now,
      cancellationReason: FRAUD_CANCELLATION_REASON,
      participationConfirmedAt: null,
      frozenAt: null,
      frozenReason: null,
      frozenByUserId: null,
      dateCheckRequiredAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(competitions.id, competitionId),
        eq(competitions.status, "published"),
        isNull(competitions.cancelledAt),
        isNotNull(competitions.frozenAt),
      ),
    )
    .returning({ id: competitions.id });

  if (!cancelledRow) {
    throw new CompetitionFreezeError(
      "competition_already_cancelled",
      409,
      "This competition is no longer a frozen published competition",
    );
  }
};

const suspendInstitutionForFraud = async (
  tx: TransactionClient,
  actor: ResolvedPlatformOpsActor,
  institutionId: string,
  suspension: { note: string; now: Date },
): Promise<void> => {
  const suspended = await markInstitutionSuspended(
    tx,
    institutionId,
    suspension.note,
    suspension.now,
  );
  if (!suspended) return;

  await recordOperatorAuditEntry(tx, actor, {
    targetInstitutionId: institutionId,
    eventType: MODERATION_EVENT.institutionSuspended,
    reason: suspension.note,
  });
};

// The returned rows are the only source of the cascade's audit rows, notices and ids, so a
// competition frozen before it is never reported as frozen by it.
const freezeLiveCompetitionsOfInstitution = async (
  tx: TransactionClient,
  institutionId: string,
  freeze: { actorUserId: string; note: string; now: Date },
): Promise<Array<{ id: string; title: string }>> => {
  const frozenRows = await tx
    .update(competitions)
    .set({
      frozenAt: freeze.now,
      frozenReason: freeze.note,
      frozenByUserId: freeze.actorUserId,
      updatedAt: freeze.now,
    })
    .where(
      and(
        isLiveCompetitionOfInstitution(institutionId, freeze.now),
        eq(competitions.channel, "hosted"),
        eq(competitions.status, "published"),
        isNull(competitions.cancelledAt),
        isNull(competitions.frozenAt),
      ),
    )
    .returning({ id: competitions.id, title: competitions.title });

  return frozenRows.sort((left, right) => (left.id < right.id ? -1 : 1));
};

const recordCascadeFreezes = async (
  tx: TransactionClient,
  actor: ResolvedPlatformOpsActor,
  institutionId: string,
  cascade: { frozenIds: string[]; guidelineItem: string; note: string; fraudCompetitionId: string },
): Promise<void> => {
  for (const frozenId of cascade.frozenIds) {
    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId: institutionId,
      eventType: COMPETITION_FROZEN_EVENT,
      reason: cascade.note,
      metadata: {
        competitionId: frozenId,
        guidelineItem: cascade.guidelineItem,
        reportIds: [],
        fraudCompetitionId: cascade.fraudCompetitionId,
      },
    });
  }
};

const dispatchFraudCancellationEffects = (
  competitionId: string,
  frozenCompetitions: Array<{ id: string; title: string }>,
  notice: { guidelineItem: string; note: string; epoch: number },
): void => {
  dispatchFreezeEffects(competitionId, [
    {
      competitionId,
      kind: "cancelled_for_fraud",
      audience: "organizer",
      guidelineItem: notice.guidelineItem,
      note: notice.note,
      frozenCompetitionTitles: frozenCompetitions.map((frozen) => frozen.title),
      epoch: notice.epoch,
    },
  ]);

  finishAfterResponse(
    enqueueCompetitionCancelled({ competitionId, epoch: notice.epoch }).catch((error) => {
      logger.warn("competition.cancelled.enqueue-failed", {
        competitionId,
        error: errorMessageOf(error),
      });
    }),
  );

  for (const frozen of frozenCompetitions) {
    dispatchFreezeEffects(frozen.id, [
      { competitionId: frozen.id, kind: "frozen", audience: "participants", epoch: notice.epoch },
    ]);
  }
};

// Every competition lock of the workspace is taken before the first write and in the one ascending
// order the role change and the invitation accept take. No transfer refusal is read, and the note
// becomes the suspension reason.
export const cancelCompetitionForFraud = async (
  actorUserId: string,
  competitionId: string,
  input: { reportIds: unknown; guidelineItem: unknown; note: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ competitionId: string; cancelledAt: Date; frozenCompetitionIds: string[] }> => {
  const { reportIds, guidelineItem, note } = parseFreezeInput(input);

  const frozenCompetitions = await db.transaction(async (tx) => {
    const actor = await resolvePlatformOpsActor(tx, actorUserId);
    const target = await readInstitutionAndChannelOfCompetition(tx, competitionId);
    assertCompetitionIsHosted(target, refuseNotHosted);
    const { institutionId } = target;

    await lockInstitutionCompetitionsForPlaceCheck(tx, institutionId, fraudCancelRetryError);

    const competition = await readCompetitionForFraudCancel(tx, competitionId);

    await assertOperatorHasNoInstitutionRelationship(
      tx,
      actor,
      institutionId,
      OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
    );

    if (competition.frozenAt === null) throw notFrozenError();

    const transfersInFlight = await hasCompetitionPaymentInFlight(competitionId, tx);

    await markCompetitionCancelledForFraud(tx, competitionId, now);

    const cancelledRegistrationCount = await cancelActiveRegistrationsOfCancelledCompetition(
      tx,
      competitionId,
      now,
    );
    const disbandedTeamIds = await disbandEveryTeamOfCompetition(competitionId, now, tx);
    const actionedReportIds = await actionOpenReports(tx, competitionId, {
      reportIds,
      guidelineItem,
      note,
      actorUserId,
      now,
    });

    await suspendInstitutionForFraud(tx, actor, institutionId, { note, now });

    const cascadeFrozen = await freezeLiveCompetitionsOfInstitution(tx, institutionId, {
      actorUserId,
      note,
      now,
    });
    const frozenCompetitionIds = cascadeFrozen.map((frozen) => frozen.id);

    await recordCascadeFreezes(tx, actor, institutionId, {
      frozenIds: frozenCompetitionIds,
      guidelineItem,
      note,
      fraudCompetitionId: competitionId,
    });

    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId: institutionId,
      eventType: COMPETITION_CANCELLED_FOR_FRAUD_EVENT,
      reason: note,
      metadata: {
        competitionId,
        guidelineItem,
        reportIds: actionedReportIds,
        cancelledRegistrationCount,
        disbandedTeamCount: disbandedTeamIds.length,
        transfersInFlight,
        participationConfirmedAt: competition.participationConfirmedAt?.toISOString() ?? null,
        frozenCompetitionIds,
      },
    });

    return cascadeFrozen;
  });

  dispatchFraudCancellationEffects(competitionId, frozenCompetitions, {
    guidelineItem,
    note,
    epoch: now.getTime(),
  });

  return {
    competitionId,
    cancelledAt: now,
    frozenCompetitionIds: frozenCompetitions.map((frozen) => frozen.id),
  };
};
