import { and, eq, isNull, ne, sql } from "drizzle-orm";
import {
  ALL_CABANG_CANCELLED_REASON,
  canCancelCompetitionForInsufficientParticipation,
  canConfirmCompetitionWillProceed,
  deriveCompetitionParticipationState,
  INSUFFICIENT_PARTICIPANTS_REASON,
  type CompetitionParticipationState,
} from "@/lib/competitions/competition-participation";
import { logger } from "@/lib/logger";
import {
  enqueueCompetitionCancelled,
  enqueueCompetitionCategoryCancelled,
  enqueueCompetitionSearchSync,
} from "@/server/async/enqueue";
import { CompetitionError } from "@/server/competitions/competition-core";
import { INSTITUTION_CANCELLATION_REASON } from "@/server/competitions/competition-lifecycle";
import {
  assertCompetitionAccess,
  assertCompetitionIsHosted,
  assertCompetitionNotFrozenForOrganizer,
  competitionNotHostedError,
  PUBLIC_COMPETITION_COLUMNS,
  type CompetitionRow,
} from "@/server/competitions/competition-access";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { CATEGORY_NOT_FOUND_MESSAGE } from "@/server/competitions/hosted-cabang-fields";
import { resolveRequestedCabang } from "@/server/competitions/hosted-cabang-store";
import { getDb, type Database } from "@/server/db/client";
import { repostCategoryCountSql } from "@/server/reposts/repost-public-sql";
import { competitionCategories, competitionRegistrations, competitions } from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-participation-service");

export type CompetitionParticipationSummary = {
  minimumParticipantEntries: number | null;
  registrationEndAt: Date | null;
  participationConfirmedAt: Date | null;
  participantEntryCount: number;
  state: CompetitionParticipationState;
  canCancel: boolean;
  canConfirmProceed: boolean;
};

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

type ParticipationRule = {
  minimumParticipantEntries: number | null;
  registrationEndAt: Date | null;
  participationConfirmedAt: Date | null;
  eventStartAt: Date | null;
  cancelledAt: Date | null;
};

export const participantEntryCountSql = sql<number>`(
  count(*) filter (where ${competitionRegistrations.registrationType} = 'individual')
  + count(distinct ${competitionRegistrations.teamId})
    filter (where ${competitionRegistrations.registrationType} = 'team')
)::int`;

// Counts threshold entries rather than physical people. Individual registration rows each count
// once; all active rows carrying the same team_id collapse to one submitted-team entry.
export const countCompetitionParticipantEntries = async (
  competitionId: string,
  db: DbOrTx = getDb(),
): Promise<number> => {
  const [row] = await db
    .select({
      count: participantEntryCountSql,
    })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  return row?.count ?? 0;
};

/**
 * Records the confirmation of a competition that met its minimum at the close, before a removal
 * takes an entry away. The derived state reads "confirmed" only while the count stays at the
 * minimum, so without the record a removal after the close would reopen the cancel decision.
 */
export const confirmParticipationIfMinimumMet = async (
  tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  competition: {
    id: string;
    minimumParticipantEntries: number | null;
    registrationEndAt: Date | null;
    participationConfirmedAt: Date | null;
  },
  now: Date,
): Promise<void> => {
  const { minimumParticipantEntries, registrationEndAt } = competition;
  if (minimumParticipantEntries === null || minimumParticipantEntries < 1) return;
  if (registrationEndAt === null) return;
  if (now.getTime() < registrationEndAt.getTime()) return;
  if (competition.participationConfirmedAt !== null) return;

  const entryCount = await countCompetitionParticipantEntries(competition.id, tx);
  if (entryCount < minimumParticipantEntries) return;

  await tx
    .update(competitions)
    .set({ participationConfirmedAt: now })
    .where(and(eq(competitions.id, competition.id), isNull(competitions.participationConfirmedAt)));
};

const buildParticipationSummary = (
  rule: ParticipationRule,
  participantEntryCount: number,
  now: Date,
): CompetitionParticipationSummary => {
  const input = {
    minimumParticipantEntries: rule.minimumParticipantEntries,
    registrationEndAt: rule.registrationEndAt,
    participationConfirmedAt: rule.participationConfirmedAt,
    eventStartAt: rule.eventStartAt,
    cancelledAt: rule.cancelledAt,
    participantEntryCount,
  };

  return {
    minimumParticipantEntries: rule.minimumParticipantEntries,
    registrationEndAt: rule.registrationEndAt,
    participationConfirmedAt: rule.participationConfirmedAt,
    participantEntryCount,
    state: deriveCompetitionParticipationState(input, now),
    canCancel: canCancelCompetitionForInsufficientParticipation(input, now),
    canConfirmProceed: canConfirmCompetitionWillProceed(input, now),
  };
};

export const getCompetitionParticipationSummary = async (
  competition: Pick<
    CompetitionRow,
    | "id"
    | "minimumParticipantEntries"
    | "registrationEndAt"
    | "participationConfirmedAt"
    | "eventStartAt"
    | "cancelledAt"
  >,
  db: DbOrTx = getDb(),
  now: Date = new Date(),
): Promise<CompetitionParticipationSummary> => {
  const participantEntryCount = await countCompetitionParticipantEntries(competition.id, db);
  return buildParticipationSummary(competition, participantEntryCount, now);
};

const assertCompetitionAcceptsParticipationDecision = (competition: CompetitionRow): void => {
  if (competition.status !== "published") {
    throw new CompetitionError(
      "competition_participation_decision_unavailable",
      409,
      "Participation can only be decided for a published competition",
    );
  }
  if (competition.cancelledAt) {
    throw new CompetitionError(
      "competition_already_cancelled",
      409,
      "This competition has already been cancelled",
    );
  }
};

const assertParticipationRuleConfigured = (
  rule: Pick<ParticipationRule, "minimumParticipantEntries" | "registrationEndAt">,
): void => {
  if (
    rule.minimumParticipantEntries === null ||
    rule.minimumParticipantEntries < 1 ||
    rule.registrationEndAt === null
  ) {
    throw new CompetitionError(
      "competition_participation_not_configured",
      409,
      "This competition has no minimum-participation rule",
    );
  }
};

const assertParticipationDecisionDue = (state: CompetitionParticipationState): void => {
  if (state !== "decision_due") {
    const message =
      state === "collecting_entries"
        ? "The participation decision is not available before registrationEndAt"
        : "The competition is already confirmed and can no longer be cancelled";
    throw new CompetitionError("competition_participation_decision_unavailable", 409, message);
  }
};

const requireParticipationDecision = async (
  competition: CompetitionRow,
  db: DbOrTx,
  now: Date,
): Promise<CompetitionParticipationSummary> => {
  assertCompetitionAcceptsParticipationDecision(competition);
  assertParticipationRuleConfigured(competition);
  const summary = await getCompetitionParticipationSummary(competition, db, now);
  assertParticipationDecisionDue(summary.state);
  return summary;
};

const participationChangedConcurrentlyError = (): CompetitionError =>
  new CompetitionError(
    "competition_participation_decision_unavailable",
    409,
    "Competition participation was decided concurrently — reload and try again",
  );

const loadCompetitionForParticipationDecision = async (
  competitionId: string,
  db: DbOrTx,
): Promise<CompetitionRow> => {
  const [competition] = await db
    .select(PUBLIC_COMPETITION_COLUMNS)
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) {
    throw new CompetitionError("competition_not_found", 404, "Competition not found");
  }

  return competition;
};

export type CompetitionParticipationDecisionResult = {
  competition: CompetitionRow;
  cancelledRegistrationCount: number;
};

// A cancellation of the competition cancels every registration not already cancelled, at the
// cancellation's own time, which is how the cancelled notice finds its recipients.
export const cancelActiveRegistrationsOfCancelledCompetition = async (
  tx: DbOrTx,
  competitionId: string,
  cancelledAt: Date,
): Promise<number> => {
  const cancelledRegistrations = await tx
    .update(competitionRegistrations)
    .set({
      status: "cancelled",
      cancelledAt,
      cancellationReason: INSTITUTION_CANCELLATION_REASON,
      updatedAt: cancelledAt,
    })
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    )
    .returning({ id: competitionRegistrations.id });

  return cancelledRegistrations.length;
};

export const cancelCompetitionForInsufficientParticipation = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now?: Date,
): Promise<CompetitionParticipationDecisionResult> => {
  await assertCompetitionAccess(actorUserId, competitionId, "admin", db);

  const result = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    const decisionAt = now ?? new Date();
    const competition = await loadCompetitionForParticipationDecision(competitionId, tx);
    assertCompetitionIsHosted(competition, competitionNotHostedError);
    assertCompetitionNotFrozenForOrganizer(competition);
    await requireParticipationDecision(competition, tx, decisionAt);

    const [cancelledCompetition] = await tx
      .update(competitions)
      .set({
        cancelledAt: decisionAt,
        cancellationReason: INSUFFICIENT_PARTICIPANTS_REASON,
        updatedAt: decisionAt,
      })
      .where(
        and(
          eq(competitions.id, competitionId),
          eq(competitions.status, "published"),
          isNull(competitions.cancelledAt),
          isNull(competitions.participationConfirmedAt),
        ),
      )
      .returning(PUBLIC_COMPETITION_COLUMNS);

    if (!cancelledCompetition) throw participationChangedConcurrentlyError();

    const cancelledRegistrationCount = await cancelActiveRegistrationsOfCancelledCompetition(
      tx,
      competitionId,
      decisionAt,
    );

    return {
      competition: cancelledCompetition,
      cancelledRegistrationCount,
      decisionAt,
    };
  });

  logger.info("competition.cancelled.insufficient-participation", {
    competitionId,
    actorUserId,
    cancelledRegistrations: result.cancelledRegistrationCount,
  });

  enqueueCompetitionSearchSync({ competitionId, action: "upsert" }).catch((error) => {
    logger.error("competition.search-sync.enqueue-failed", {
      competitionId,
      action: "upsert",
      error: error instanceof Error ? error.message : String(error),
    });
  });
  enqueueCompetitionCancelled({ competitionId, epoch: result.decisionAt.getTime() }).catch(
    (error) => {
      logger.warn("competition.cancelled.enqueue-failed", {
        competitionId,
        error: error instanceof Error ? error.message : String(error),
      });
    },
  );

  return {
    competition: result.competition,
    cancelledRegistrationCount: result.cancelledRegistrationCount,
  };
};

export const confirmCompetitionWillProceed = async (
  actorUserId: string,
  competitionId: string,
  db: Database = getDb(),
  now?: Date,
): Promise<CompetitionParticipationDecisionResult> => {
  await assertCompetitionAccess(actorUserId, competitionId, "admin", db);

  const competition = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    const decisionAt = now ?? new Date();
    const currentCompetition = await loadCompetitionForParticipationDecision(competitionId, tx);
    assertCompetitionIsHosted(currentCompetition, competitionNotHostedError);
    assertCompetitionNotFrozenForOrganizer(currentCompetition);
    await requireParticipationDecision(currentCompetition, tx, decisionAt);

    const [confirmedCompetition] = await tx
      .update(competitions)
      .set({ participationConfirmedAt: decisionAt, updatedAt: decisionAt })
      .where(
        and(
          eq(competitions.id, competitionId),
          eq(competitions.status, "published"),
          isNull(competitions.cancelledAt),
          isNull(competitions.participationConfirmedAt),
        ),
      )
      .returning(PUBLIC_COMPETITION_COLUMNS);

    if (!confirmedCompetition) throw participationChangedConcurrentlyError();

    return confirmedCompetition;
  });

  logger.info("competition.participation.confirmed", { competitionId, actorUserId });
  return { competition, cancelledRegistrationCount: 0 };
};

export type CabangParticipationDecisionResult = {
  category: {
    id: string;
    cancelledAt: Date | null;
    cancellationReason: string | null;
    participationConfirmedAt: Date | null;
  };
  cancelledRegistrationCount: number;
  competitionCancelled: boolean;
};

type CabangParticipation = ParticipationRule & { id: string };

const cabangDecisionColumns = {
  id: competitionCategories.id,
  cancelledAt: competitionCategories.cancelledAt,
  cancellationReason: competitionCategories.cancellationReason,
  participationConfirmedAt: competitionCategories.participationConfirmedAt,
};

const cabangNotFoundError = (): CompetitionError =>
  new CompetitionError("competition_category_not_found", 404, CATEGORY_NOT_FOUND_MESSAGE);

const loadCabangForParticipation = async (
  db: DbOrTx,
  competitionId: string,
  categoryId: string,
): Promise<CabangParticipation | null> => {
  const [cabang] = await db
    .select({
      id: competitionCategories.id,
      minimumParticipantEntries: competitionCategories.minimumParticipantEntries,
      registrationEndAt: competitionCategories.registrationEndAt,
      participationConfirmedAt: competitionCategories.participationConfirmedAt,
      cancelledAt: competitionCategories.cancelledAt,
      eventStartAt: competitions.eventStartAt,
    })
    .from(competitionCategories)
    .innerJoin(competitions, eq(competitions.id, competitionCategories.competitionId))
    .where(
      and(
        eq(competitionCategories.id, categoryId),
        eq(competitionCategories.competitionId, competitionId),
      ),
    )
    .limit(1);

  return cabang ?? null;
};

export const countCabangParticipantEntries = async (
  competitionId: string,
  categoryId: string,
  db: DbOrTx = getDb(),
): Promise<number> => {
  const [row] = await db
    .select({ count: participantEntryCountSql })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.categoryId, categoryId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  return row?.count ?? 0;
};

const summarizeCabangParticipation = async (
  competitionId: string,
  cabang: CabangParticipation,
  db: DbOrTx,
  now: Date,
): Promise<CompetitionParticipationSummary> => {
  const participantEntryCount = await countCabangParticipantEntries(competitionId, cabang.id, db);
  return buildParticipationSummary(cabang, participantEntryCount, now);
};

export const getCabangParticipationSummary = async (
  competitionId: string,
  categoryId: string,
  db: DbOrTx = getDb(),
  now: Date = new Date(),
): Promise<CompetitionParticipationSummary | null> => {
  const cabang = await loadCabangForParticipation(db, competitionId, categoryId);
  if (!cabang) return null;
  return summarizeCabangParticipation(competitionId, cabang, db, now);
};

const requireCabangParticipationDecision = async (
  competition: CompetitionRow,
  cabang: CabangParticipation,
  db: DbOrTx,
  now: Date,
): Promise<CompetitionParticipationSummary> => {
  assertCompetitionAcceptsParticipationDecision(competition);
  if (cabang.cancelledAt !== null) {
    throw new CompetitionError(
      "competition_already_cancelled",
      409,
      "This cabang has already been cancelled",
    );
  }
  assertParticipationRuleConfigured(cabang);
  const summary = await summarizeCabangParticipation(competition.id, cabang, db, now);
  assertParticipationDecisionDue(summary.state);
  return summary;
};

const loadDecidableCabang = async (
  tx: DbOrTx,
  competitionId: string,
  categoryId: string,
  decisionAt: Date,
): Promise<CabangParticipation> => {
  const competition = await loadCompetitionForParticipationDecision(competitionId, tx);
  assertCompetitionIsHosted(competition, competitionNotHostedError);
  assertCompetitionNotFrozenForOrganizer(competition);
  const cabang = await loadCabangForParticipation(tx, competitionId, categoryId);
  if (!cabang) throw cabangNotFoundError();
  await requireCabangParticipationDecision(competition, cabang, tx, decisionAt);
  return cabang;
};

const cabangCountOf = async (tx: DbOrTx, competitionId: string): Promise<number> => {
  const [row] = await tx
    .select({ count: repostCategoryCountSql })
    .from(competitions)
    .where(eq(competitions.id, competitionId));

  return row?.count ?? 0;
};

// A cabang cancel cancels every registration of that cabang not already cancelled, at the decision
// time and with its reason, which is how the cabang notice finds its recipients.
const cancelActiveRegistrationsOfCancelledCabang = async (
  tx: DbOrTx,
  competitionId: string,
  categoryId: string,
  cancelledAt: Date,
): Promise<number> => {
  const cancelledRegistrations = await tx
    .update(competitionRegistrations)
    .set({
      status: "cancelled",
      cancelledAt,
      cancellationReason: INSUFFICIENT_PARTICIPANTS_REASON,
      updatedAt: cancelledAt,
    })
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.categoryId, categoryId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    )
    .returning({ id: competitionRegistrations.id });

  return cancelledRegistrations.length;
};

// DEC-0329: the competition is cancelled only when no cabang of it is left uncancelled, judged in
// the write itself, after the cabang's own write and under the participation lock that every
// cabang decision takes, so two cancels of the last two cabang cannot both miss it.
const cancelCompetitionWhenEveryCabangIsCancelled = async (
  tx: DbOrTx,
  competitionId: string,
  cancelledAt: Date,
): Promise<boolean> => {
  const cancelledCompetitions = await tx
    .update(competitions)
    .set({
      cancelledAt,
      cancellationReason: ALL_CABANG_CANCELLED_REASON,
      updatedAt: cancelledAt,
    })
    .where(
      and(
        eq(competitions.id, competitionId),
        eq(competitions.status, "published"),
        isNull(competitions.cancelledAt),
        sql`not exists (
          select 1 from ${competitionCategories}
          where ${competitionCategories.competitionId} = ${competitions.id}
            and ${competitionCategories.cancelledAt} is null
        )`,
      ),
    )
    .returning({ id: competitions.id });

  return cancelledCompetitions.length > 0;
};

export const cancelCabangForInsufficientParticipation = async (
  actorUserId: string,
  competitionId: string,
  categoryId: string,
  db: Database = getDb(),
  now?: Date,
): Promise<CabangParticipationDecisionResult> => {
  await assertCompetitionAccess(actorUserId, competitionId, "admin", db);

  const result = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    const decisionAt = now ?? new Date();
    await loadDecidableCabang(tx, competitionId, categoryId, decisionAt);

    const [cancelledCabang] = await tx
      .update(competitionCategories)
      .set({
        cancelledAt: decisionAt,
        cancellationReason: INSUFFICIENT_PARTICIPANTS_REASON,
        updatedAt: decisionAt,
      })
      .where(
        and(
          eq(competitionCategories.id, categoryId),
          eq(competitionCategories.competitionId, competitionId),
          isNull(competitionCategories.cancelledAt),
          isNull(competitionCategories.participationConfirmedAt),
        ),
      )
      .returning(cabangDecisionColumns);

    if (!cancelledCabang) throw participationChangedConcurrentlyError();

    const cancelledRegistrationCount = await cancelActiveRegistrationsOfCancelledCabang(
      tx,
      competitionId,
      categoryId,
      decisionAt,
    );
    const competitionCancelled = await cancelCompetitionWhenEveryCabangIsCancelled(
      tx,
      competitionId,
      decisionAt,
    );
    const isOnlyCabang = (await cabangCountOf(tx, competitionId)) === 1;

    return {
      category: cancelledCabang,
      cancelledRegistrationCount,
      competitionCancelled,
      isOnlyCabang,
      decisionAt,
    };
  });

  logger.info("competition.category.cancelled.insufficient-participation", {
    competitionId,
    categoryId,
    actorUserId,
    cancelledRegistrations: result.cancelledRegistrationCount,
    competitionCancelled: result.competitionCancelled,
  });

  enqueueCompetitionSearchSync({ competitionId, action: "upsert" }).catch((error) => {
    logger.error("competition.search-sync.enqueue-failed", {
      competitionId,
      action: "upsert",
      error: error instanceof Error ? error.message : String(error),
    });
  });
  // A competition with one cabang is one competition to its participants, so its only cabang being
  // cancelled sends the competition notice and never the cabang one.
  if (result.isOnlyCabang) {
    enqueueCompetitionCancelled({
      competitionId,
      epoch: result.decisionAt.getTime(),
    }).catch((error) => {
      logger.warn("competition.cancelled.enqueue-failed", {
        competitionId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  } else {
    enqueueCompetitionCategoryCancelled({
      competitionId,
      categoryId,
      epoch: result.decisionAt.getTime(),
    }).catch((error) => {
      logger.warn("competition.category_cancelled.enqueue-failed", {
        competitionId,
        categoryId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  return {
    category: result.category,
    cancelledRegistrationCount: result.cancelledRegistrationCount,
    competitionCancelled: result.competitionCancelled,
  };
};

export const confirmCabangWillProceed = async (
  actorUserId: string,
  competitionId: string,
  categoryId: string,
  db: Database = getDb(),
  now?: Date,
): Promise<CabangParticipationDecisionResult> => {
  await assertCompetitionAccess(actorUserId, competitionId, "admin", db);

  const category = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    const decisionAt = now ?? new Date();
    await loadDecidableCabang(tx, competitionId, categoryId, decisionAt);

    const [confirmedCabang] = await tx
      .update(competitionCategories)
      .set({ participationConfirmedAt: decisionAt, updatedAt: decisionAt })
      .where(
        and(
          eq(competitionCategories.id, categoryId),
          eq(competitionCategories.competitionId, competitionId),
          isNull(competitionCategories.cancelledAt),
          isNull(competitionCategories.participationConfirmedAt),
        ),
      )
      .returning(cabangDecisionColumns);

    if (!confirmedCabang) throw participationChangedConcurrentlyError();

    return confirmedCabang;
  });

  logger.info("competition.category.participation.confirmed", {
    competitionId,
    categoryId,
    actorUserId,
  });
  return { category, cancelledRegistrationCount: 0, competitionCancelled: false };
};

/**
 * Records the confirmation of a cabang that met its minimum at its close, before a removal takes an
 * entry away, as confirmParticipationIfMinimumMet does for a competition with no cabang. It writes
 * only inside the window from the cabang's close to the event start.
 */
export const confirmCabangParticipationIfMinimumMet = async (
  tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  competitionId: string,
  categoryId: string,
  now: Date,
): Promise<void> => {
  const cabang = await loadCabangForParticipation(tx, competitionId, categoryId);
  if (!cabang) return;

  const { minimumParticipantEntries, registrationEndAt, eventStartAt } = cabang;
  if (minimumParticipantEntries === null || minimumParticipantEntries < 1) return;
  if (registrationEndAt === null) return;
  if (now.getTime() < registrationEndAt.getTime()) return;
  if (cabang.participationConfirmedAt !== null || cabang.cancelledAt !== null) return;
  if (eventStartAt !== null && now.getTime() >= eventStartAt.getTime()) return;

  const entryCount = await countCabangParticipantEntries(competitionId, categoryId, tx);
  if (entryCount < minimumParticipantEntries) return;

  await tx
    .update(competitionCategories)
    .set({ participationConfirmedAt: now, updatedAt: now })
    .where(
      and(
        eq(competitionCategories.id, categoryId),
        eq(competitionCategories.competitionId, competitionId),
        isNull(competitionCategories.participationConfirmedAt),
        isNull(competitionCategories.cancelledAt),
      ),
    );
};

export const resolveParticipationTarget = async (
  competitionId: string,
  requested: unknown,
  db: Database = getDb(),
): Promise<{ kind: "competition" } | { kind: "cabang"; categoryId: string }> => {
  const choice = await resolveRequestedCabang(db, competitionId, requested);
  if (choice.kind === "no_cabang") return { kind: "competition" };
  if (choice.kind === "cabang") return { kind: "cabang", categoryId: choice.categoryId };
  if (choice.kind === "not_found") throw cabangNotFoundError();
  throw new CompetitionError(
    "competition_invalid_payload",
    400,
    "categoryId is required for a competition with more than one cabang",
  );
};
