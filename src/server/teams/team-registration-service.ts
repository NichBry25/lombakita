import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-registration-service");

import { and, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import {
  INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE,
  REGISTRATION_FEE_CHANGED_MESSAGE,
} from "@/lib/errors/error-copy";
import { getDb, type Database } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/pg-error-code";
import { enqueueRegistrationConfirmed, enqueueRegistrationCancelled } from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { recordOrganizerActivityQuietly } from "@/server/notifications/organizer-activity-batch";
import {
  competitionRegistrations,
  competitions,
  teamInvitations,
  teamMemberships,
  teams,
  users,
  type CompetitionRegistrationStatus,
} from "@/server/db/schema";
import { TeamError } from "@/server/teams/team-core";
import { lockTeamRow, type LockedTeam } from "@/server/teams/team-row-lock";
import { isRemovedFromCompetition } from "@/server/participants/participant-removal-service";
import { REMOVED_MEMBER_SUBMIT_MESSAGE } from "@/server/participants/participant-removal-core";
import {
  cancelExpiredTeamInvitations,
  setOpenTeamInvitationsExpiryToClose,
} from "@/server/teams/registered-team";
import { MAX_CANCELLATION_REASON_LENGTH } from "@/server/registrations/registration-core";
import { isParticipantCancellationClosedByRegistrationClose } from "@/lib/competitions/competition-participation";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import {
  assertCompetitionTakesNewParticipantsUnderLock,
  assertInstitutionNotSuspended,
  isCompetitionHost,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import { loadEntryCabang, type EntryCabang } from "@/server/competitions/hosted-cabang-store";
import {
  findAnyTeamRegistrationRow,
  hasSubmittedPaymentProof,
  lockPaymentGroupAnchorRow,
} from "@/server/finance/paid-registration";
import {
  createRegistrationPayment,
  isShownFeeOutdated,
  loadRegistrationPricing,
} from "@/server/registrations/registration-payment";
import {
  askRequiredDocumentsForRegistrations,
  notifyRegistrantsOfRequiredDocuments,
  type AskRequiredDocumentsResult,
} from "@/server/registration-documents/registration-document-service";

const DAY_MS = 24 * 60 * 60 * 1000;

type CompetitionSnapshot = {
  id: string;
  institutionId: string;
  status: "draft" | "published" | "archived";
  mode: "individual" | "team" | "both" | null;
  minTeamSize: number | null;
  maxTeamSize: number | null;
  registrationStartAt: Date | null;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  cancelledAt: Date | null;
  frozenAt: Date | null;
  allowCancellation: boolean;
  cancellationCutoffDays: number | null;
};

type TeamSnapshot = {
  id: string;
  competitionId: string;
  categoryId: string;
  captainId: string;
  status: "forming" | "submitted" | "cancelled";
};

type TeamRegistrationResult = {
  teamId: string;
  status: "submitted" | "forming";
  registrations: { id: string; studentId: string; status: CompetitionRegistrationStatus }[];
};

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

const loadTeam = async (teamId: string, db: Database): Promise<TeamSnapshot | null> => {
  const [row] = await db
    .select({
      id: teams.id,
      competitionId: teams.competitionId,
      categoryId: teams.categoryId,
      captainId: teams.captainId,
      status: teams.status,
    })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);
  return row ?? null;
};

const requireTeamEntryCabang = (cabang: EntryCabang | null): EntryCabang => {
  if (!cabang) {
    throw new TeamError("team_category_not_found", "Cabang tidak ditemukan di lomba ini.");
  }
  return cabang;
};

const loadCompetition = async (
  competitionId: string,
  db: DbOrTx,
): Promise<CompetitionSnapshot | null> => {
  const [row] = await db
    .select({
      id: competitions.id,
      institutionId: competitions.institutionId,
      status: competitions.status,
      mode: competitions.mode,
      minTeamSize: competitions.minTeamSize,
      maxTeamSize: competitions.maxTeamSize,
      registrationStartAt: competitions.registrationStartAt,
      registrationEndAt: competitions.registrationEndAt,
      eventStartAt: competitions.eventStartAt,
      cancelledAt: competitions.cancelledAt,
      frozenAt: competitions.frozenAt,
      allowCancellation: competitions.allowCancellation,
      cancellationCutoffDays: competitions.cancellationCutoffDays,
    })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), isNull(competitions.deletedAt)))
    .limit(1);
  return row ?? null;
};

// Returns the registration close it checked, which is the cabang's.
const assertCompetitionAcceptsTeamRegistration = (
  competition: CompetitionSnapshot,
  cabang: EntryCabang,
  now: Date,
): Date => {
  if (competition.status !== "published" || competition.cancelledAt) {
    throw new TeamError(
      "team_competition_not_published",
      "Competition is not open for registration",
    );
  }
  if (cabang.cancelledAt) throw new TeamError("cabang_cancelled", "Cabang has been cancelled");
  if (cabang.mode === "individual") {
    throw new TeamError(
      "team_registration_not_allowed",
      "This competition does not accept team registration",
    );
  }
  if (
    competition.registrationStartAt &&
    competition.registrationStartAt.getTime() > now.getTime()
  ) {
    throw new TeamError("registration_not_yet_open", "Registration window has not yet opened");
  }
  if (!cabang.registrationEndAt || cabang.registrationEndAt.getTime() <= now.getTime()) {
    throw new TeamError("registration_window_closed", "Registration window has closed");
  }
  return cabang.registrationEndAt;
};

// A competition whose institution is suspended, by staff or by an account deletion that anonymised
// it, takes no new team and no new team member. Leaving and cancelling are not refused here.
const assertInstitutionTakesNewTeamRegistrations = async (
  institutionId: string,
  tx: DbOrTx,
): Promise<void> => {
  try {
    await assertInstitutionNotSuspended(institutionId, tx);
  } catch (error) {
    if (error instanceof CompetitionError && error.code === "institution_suspended") {
      throw new TeamError("institution_suspended", INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE);
    }
    throw error;
  }
};

const assertTeamCancellationWindowOpen = (
  competition: CompetitionSnapshot,
  cabangClose: Date | null,
  now: Date,
): void => {
  if (isParticipantCancellationClosedByRegistrationClose(cabangClose, now)) {
    throw new TeamError(
      "cancellation_window_closed",
      "The cancellation window closed when registration closed",
    );
  }

  const cutoffDays = competition.cancellationCutoffDays;
  if (!competition.eventStartAt || cutoffDays === null) {
    throw new TeamError("cancellation_window_closed", "The cancellation window is closed");
  }
  // During a freeze only the days-before-the-event cutoff is lifted, so the window ends at the
  // event start. The arms above still refuse.
  const effectiveCutoffDays = competition.frozenAt === null ? cutoffDays : 0;
  if (now.getTime() > competition.eventStartAt.getTime() - effectiveCutoffDays * DAY_MS) {
    throw new TeamError("cancellation_window_closed", "The cancellation window has closed");
  }
};

// A deleted account keeps its membership, so a deletion that has committed is left out here: that
// account is neither counted nor registered. A suspended account stays in.
const selectRegistrableMembers = (teamId: string, db: DbOrTx) =>
  db
    .select({
      membershipId: teamMemberships.id,
      userId: teamMemberships.userId,
      legalVersion: teamMemberships.legalVersion,
    })
    .from(teamMemberships)
    .innerJoin(users, eq(users.id, teamMemberships.userId))
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.status, "active"),
        ne(users.status, "deactivated"),
      ),
    );

// The key share lock on each account row makes a deletion wait for this transaction, or makes this
// read wait for the deletion and then leave that account out.
const lockRegistrableMembers = (teamId: string, tx: TransactionClient) =>
  selectRegistrableMembers(teamId, tx).for("key share", { of: users });

// A registered team holds a registration row for every active membership, so the memberships the
// registration left out end with it.
const endMembershipsOfDeletedAccounts = async (
  tx: TransactionClient,
  teamId: string,
): Promise<void> => {
  const accountIsDeleted = sql`exists (select 1 from ${users} where ${eq(users.id, teamMemberships.userId)} and ${eq(users.status, "deactivated")})`;
  await tx
    .update(teamMemberships)
    .set({ status: "removed" })
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.status, "active"),
        accountIsDeleted,
      ),
    );
};

const countOpenTeamInvitations = async (db: DbOrTx, teamId: string, now: Date): Promise<number> => {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(teamInvitations)
    .where(
      and(
        eq(teamInvitations.teamId, teamId),
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
        gt(teamInvitations.expiresAt, now),
      ),
    );
  return row?.count ?? 0;
};

const assertFreeTeamSeatsWithinSize = (
  seatCount: number,
  sizes: { minTeamSize: number | null; maxTeamSize: number | null },
): void => {
  if (sizes.minTeamSize !== null && seatCount < sizes.minTeamSize) {
    throw new TeamError(
      "team_size_insufficient",
      `Team has ${seatCount} member(s) and open invitation(s); minimum is ${sizes.minTeamSize}`,
      { seatCount, minTeamSize: sizes.minTeamSize },
    );
  }
  if (sizes.maxTeamSize !== null && seatCount > sizes.maxTeamSize) {
    throw new TeamError(
      "team_size_exceeded",
      `Team has ${seatCount} member(s) and open invitation(s); maximum is ${sizes.maxTeamSize}`,
      { seatCount, maxTeamSize: sizes.maxTeamSize },
    );
  }
};

const assertPaidTeamMembersWithinSize = (
  memberCount: number,
  sizes: { minTeamSize: number | null; maxTeamSize: number | null },
): void => {
  if (sizes.minTeamSize !== null && memberCount < sizes.minTeamSize) {
    throw new TeamError(
      "team_size_insufficient",
      `Team has ${memberCount} active member(s); minimum is ${sizes.minTeamSize}`,
      { activeMemberCount: memberCount, minTeamSize: sizes.minTeamSize },
    );
  }
  if (sizes.maxTeamSize !== null && memberCount > sizes.maxTeamSize) {
    throw new TeamError(
      "team_size_exceeded",
      `Team has ${memberCount} active member(s); maximum is ${sizes.maxTeamSize}`,
      { activeMemberCount: memberCount, maxTeamSize: sizes.maxTeamSize },
    );
  }
};

// Whether a payment proof was ever sent for this team's money, in any status (DEC-0174: the
// proof, not the competition's price). Asked only of a forming team, whose registrations are all
// cancelled: one cancelled row stands for the team, because hasSubmittedPaymentProof reads every
// payment anchored on any row sharing its team_id. Asked of a submitted team it would also count
// a proof on the payment of its live registration. The page asks the same question with this
// reader, so it never offers what the server refuses.
export const hasFormingTeamSentPaymentProof = async (
  teamId: string,
  competitionId: string,
  db: DbOrTx = getDb(),
): Promise<boolean> => {
  // A never-cancelled submitted team has no cancelled row, so its live proof is not counted. Not
  // findAnyTeamRegistrationRow, which would count it.
  const [cancelledRow] = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.status, "cancelled"),
      ),
    )
    .limit(1);

  if (!cancelledRow) return false;
  return hasSubmittedPaymentProof(cancelledRow.id, db);
};

const assertFormingTeamSentNoPaymentProof = async (
  teamId: string,
  competitionId: string,
  tx: TransactionClient,
): Promise<void> => {
  if (await hasFormingTeamSentPaymentProof(teamId, competitionId, tx)) {
    throw new TeamError(
      "team_register_again_closed_by_payment_proof",
      "A payment proof was sent for a cancelled registration of this team, so it cannot register again",
    );
  }
};

// Assert that the caller is the active captain of this team and that the team belongs to the
// URL competitionId. A teamId/competitionId mismatch returns 404 — never 403 — so attackers
// cannot probe team ownership across competitions by URL forging.
const assertCaptainAccess = (
  team: TeamSnapshot,
  competitionId: string,
  callerUserId: string,
): void => {
  if (team.competitionId !== competitionId) {
    throw new TeamError("team_not_found", "Team not found");
  }
  if (team.captainId !== callerUserId) {
    throw new TeamError("team_not_captain", "Only the team captain may perform this action");
  }
};

// Re-reads who the captain is under the team row lock. The check before the transaction is only a
// fast refusal: a hand-over can commit between it and the write.
const lockTeamAsCaptain = async (
  tx: TransactionClient,
  teamId: string,
  callerUserId: string,
): Promise<LockedTeam> => {
  const lockedTeam = await lockTeamRow(tx, teamId);
  if (!lockedTeam) throw new TeamError("team_not_found", "Team not found");
  if (lockedTeam.captainId !== callerUserId) {
    throw new TeamError("team_not_captain", "Only the team captain may perform this action");
  }
  return lockedTeam;
};

// Refuses the registration while any member it would register, the captain included, is an owner
// or staff member of the competition's institution, whenever they became one.
const assertNoCompetitionHostOnTeam = async (
  tx: DbOrTx,
  userIds: readonly string[],
  competitionId: string,
): Promise<void> => {
  for (const userId of userIds) {
    if (await isCompetitionHost(userId, competitionId, tx)) {
      throw new TeamError(
        "team_member_host_of_competition",
        "A member of this team is an owner or staff member of the competition's institution",
      );
    }
  }
};

// Refuses the registration while any member it would register was removed from the competition by
// its host. The captain who submits is not the one refused, so the message names the cause.
const assertNoMemberRemovedByHost = async (
  tx: DbOrTx,
  userIds: readonly string[],
  competitionId: string,
): Promise<void> => {
  for (const userId of userIds) {
    if (await isRemovedFromCompetition(tx, userId, competitionId)) {
      throw new TeamError("team_member_removed_by_host", REMOVED_MEMBER_SUBMIT_MESSAGE);
    }
  }
};

// Captain submits the team for the given competition. Pre-transaction guards run in
// the order documented in the implementation prompt. The actual writes happen inside a single
// transaction with a TOCTOU backstop on the team status update.
export const submitTeamRegistration = async (
  callerUserId: string,
  competitionId: string,
  teamId: string,
  db: Database = getDb(),
  now?: Date,
  expectedFeeAmount?: unknown,
): Promise<TeamRegistrationResult> => {
  const requestAt = now ?? new Date();
  // (a) team exists and belongs to the URL competition; caller is the captain.
  const team = await loadTeam(teamId, db);
  if (!team) {
    throw new TeamError("team_not_found", "Team not found");
  }
  assertCaptainAccess(team, competitionId, callerUserId);

  // (b) team is in forming state.
  if (team.status !== "forming") {
    throw new TeamError("team_not_forming", "Team is no longer in forming state", {
      currentStatus: team.status,
    });
  }

  // (c) competition exists and is published.
  const competition = await loadCompetition(competitionId, db);
  if (!competition) {
    throw new TeamError("team_competition_not_found", "Competition not found");
  }
  // (c-e) publication, mode, and registration window. If start is null the window is treated
  // as immediately open (matches the individual-registration helper which only enforces end).
  const cabang = requireTeamEntryCabang(await loadEntryCabang(db, competitionId, team.categoryId));
  assertCompetitionAcceptsTeamRegistration(competition, cabang, requestAt);
  // A team of a free cabang registers once joined members plus open invites reach the size. A team
  // of a paid cabang still needs every member joined.
  const countsOpenInvitations = !cabang.isPaid;

  // (f) load active members for the fast refusals below. A join or a leave can commit after this
  // read, so the members who get registered are read again under the lock.
  const membersBeforeLock = await selectRegistrableMembers(teamId, db);

  // (g) team size bounds. Both bounds optional; only enforced when set on the cabang.
  if (!countsOpenInvitations) {
    assertPaidTeamMembersWithinSize(membersBeforeLock.length, cabang);
  }

  const memberUserIdsBeforeLock = membersBeforeLock.map((m) => m.userId);

  // (h) pre-check existing non-cancelled registrations for any member in the team's cabang. The
  // partial unique index is the safety net; this pre-check answers 409 before the write. The
  // refusal names no account, because the captain is not told who else is registered.
  const existingRegs = memberUserIdsBeforeLock.length
    ? await db
        .select({
          status: competitionRegistrations.status,
        })
        .from(competitionRegistrations)
        .where(
          and(
            eq(competitionRegistrations.competitionId, competitionId),
            eq(competitionRegistrations.categoryId, team.categoryId),
            inArray(competitionRegistrations.studentId, memberUserIdsBeforeLock),
          ),
        )
    : [];
  const holdsActiveRegistration = existingRegs.some((r) => r.status !== "cancelled");
  if (holdsActiveRegistration) {
    throw new TeamError(
      "team_member_already_registered",
      "One or more team members are already registered for this competition",
    );
  }

  // Atomic write: insert one registration with type='team' per active member whose account is not
  // deleted, flip the team status to submitted. The team UPDATE WHERE clause re-checks
  // status='forming' (TOCTOU backstop) — zero rows changed means a concurrent disband/submit
  // landed first.
  let submitted: { result: TeamRegistrationResult; askedDocuments: AskRequiredDocumentsResult };
  try {
    submitted = await db.transaction(async (tx) => {
      await acquireCompetitionParticipationLock(tx, competitionId);
      await assertCompetitionTakesNewParticipantsUnderLock(
        tx,
        competitionId,
        (code, message) => new TeamError(code, message),
      );
      const lockedTeam = await lockTeamAsCaptain(tx, teamId, callerUserId);
      const mutationAt = now ?? new Date();
      const lockedCompetition = await loadCompetition(competitionId, tx);
      if (!lockedCompetition) {
        throw new TeamError("team_competition_not_found", "Competition not found");
      }
      const lockedCabang = requireTeamEntryCabang(
        await loadEntryCabang(tx, competitionId, team.categoryId),
      );
      const closesAt = assertCompetitionAcceptsTeamRegistration(
        lockedCompetition,
        lockedCabang,
        mutationAt,
      );
      await assertInstitutionTakesNewTeamRegistrations(lockedCompetition.institutionId, tx);
      const lockedCountsOpenInvitations = !lockedCabang.isPaid;
      // The size rule was chosen from the fee read before the lock, so a fee changed since is refused.
      if (lockedCountsOpenInvitations !== countsOpenInvitations) {
        throw new TeamError(
          "team_state_conflict",
          "The competition's fee changed during registration. Reload and retry.",
        );
      }

      // Read under the participation lock, which every accept and every leave also takes. A join or
      // a leave commits before this read and counts here, or waits and meets a registered team.
      const registrationMembers = await lockRegistrableMembers(teamId, tx);
      const registrationUserIds = registrationMembers.map((member) => member.userId);
      if (countsOpenInvitations) {
        const openInvitationCount = await countOpenTeamInvitations(tx, teamId, mutationAt);
        assertFreeTeamSeatsWithinSize(
          registrationMembers.length + openInvitationCount,
          lockedCabang,
        );
      } else {
        assertPaidTeamMembersWithinSize(registrationMembers.length, lockedCabang);
      }

      await assertFormingTeamSentNoPaymentProof(teamId, competitionId, tx);
      await assertNoCompetitionHostOnTeam(tx, registrationUserIds, competitionId);
      await assertNoMemberRemovedByHost(tx, registrationUserIds, competitionId);

      const legalVersionByUserId = new Map(
        registrationMembers.map((member) => [member.userId, member.legalVersion] as const),
      );

      const insertedRows = await tx
        .insert(competitionRegistrations)
        .values(
          registrationUserIds.map((userId) => ({
            competitionId,
            categoryId: team.categoryId,
            studentId: userId,
            teamId,
            registrationType: "team" as const,
            status: "confirmed" as const,
            registeredAt: mutationAt,
            legalVersion: legalVersionByUserId.get(userId) ?? null,
          })),
        )
        .returning({
          id: competitionRegistrations.id,
          studentId: competitionRegistrations.studentId,
          status: competitionRegistrations.status,
        });

      const teamUpdate = await tx
        .update(teams)
        .set({ status: "submitted", updatedAt: mutationAt })
        .where(and(eq(teams.id, teamId), eq(teams.status, "forming")))
        .returning({ id: teams.id });

      if (teamUpdate.length !== 1) {
        // CAS guard: zero rows means the team transitioned out of forming between the read
        // above and this UPDATE. Throwing rolls the inserts back.
        throw new TeamError(
          "team_state_conflict",
          "Team state changed during submission — reload and retry",
        );
      }

      await endMembershipsOfDeletedAccounts(tx, teamId);

      if (countsOpenInvitations) {
        await cancelExpiredTeamInvitations(tx, teamId, mutationAt);
        await setOpenTeamInvitationsExpiryToClose(tx, teamId, closesAt, mutationAt);
      }

      // ONE PAYMENT FOR THE WHOLE TEAM, anchored on the CAPTAIN'S row.
      //
      // N members produce N registration rows but a single debt, so the payment attaches to one of
      // them and the payment-group predicates resolve the rest back to it through `team_id`.
      // Charging per row would bill a four-person team four times; anchoring on an arbitrary row
      // would make which member pays depend on insert order.
      //
      // Same transaction as the registrations and the team transition, so a priced team is either
      // fully registered and priced or not registered at all.
      const captainRegistration = insertedRows.find(
        (row) => row.studentId === lockedTeam.captainId,
      );

      if (!captainRegistration) {
        // The captain is required to be an active member, so this is unreachable. Asserted because
        // silently anchoring on someone else would put another member's name on the debt.
        throw new TeamError(
          "team_registration_invariant_violation",
          "The captain has no registration row to anchor the team's payment on",
        );
      }

      const pricing = await loadRegistrationPricing(competitionId, team.categoryId, mutationAt, tx);

      if (isShownFeeOutdated(expectedFeeAmount, pricing)) {
        throw new TeamError("registration_fee_changed", REGISTRATION_FEE_CHANGED_MESSAGE);
      }

      if (pricing) {
        await createRegistrationPayment(
          pricing,
          captainRegistration.id,
          lockedTeam.captainId,
          mutationAt,
          tx,
        );
      }

      const askedDocuments = await askRequiredDocumentsForRegistrations(
        tx,
        competitionId,
        insertedRows.map((row) => ({ id: row.id, studentId: row.studentId, teamId })),
        mutationAt,
      );

      logger.info("team_registration.submitted", {
        teamId,
        competitionId,
        memberCount: registrationUserIds.length,
      });

      return {
        result: {
          teamId,
          status: "submitted" as const,
          registrations: insertedRows,
        },
        askedDocuments,
      };
    });
  } catch (error) {
    if (error instanceof TeamError) throw error;
    const code = pgErrorCode(error);
    // Partial unique index can fire when a member registered as individual between the
    // pre-check and the INSERT. Translate to the same external code.
    if (code === "23505") {
      throw new TeamError(
        "team_member_already_registered",
        "One or more team members are already registered for this competition",
      );
    }
    // CHECK-constraint violation backstop for `competition_registrations_type_team_id_chk`.
    // All current code paths write `registrationType: "team"` + `teamId` atomically, so this
    // is unreachable today. Mirrors the `team_name_taken` 23505 defense — surfaces
    // a typed 422 instead of a raw 500 if a future regression ever produces a row that
    // violates the type/team_id co-presence invariant.
    if (code === "23514") {
      throw new TeamError(
        "team_registration_invariant_violation",
        "Team registration row violates a database invariant — refresh and retry",
      );
    }
    throw error;
  }

  const submitResult = submitted.result;
  await notifyRegistrantsOfRequiredDocuments(competitionId, submitted.askedDocuments, db);

  for (const reg of submitResult.registrations) {
    finishAfterResponse(
      enqueueRegistrationConfirmed({
        registrationId: reg.id,
        studentId: reg.studentId,
        competitionId,
        registrationType: "team",
      }).catch((err: unknown) => {
        logger.warn("registration.confirmed.enqueue_failed", {
          registrationId: reg.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }),
    );
  }

  const [firstRegistration] = submitResult.registrations;
  if (firstRegistration) {
    await recordOrganizerActivityQuietly(db, {
      registrationId: firstRegistration.id,
      activityKind: "registration",
    });
  }

  return submitResult;
};

// False when the team was no longer submitted. The team's registration rows are the caller's.
export const setSubmittedTeamToForming = async (
  tx: TransactionClient,
  teamId: string,
  mutationAt: Date,
): Promise<boolean> => {
  const updated = await tx
    .update(teams)
    .set({ status: "forming", updatedAt: mutationAt })
    .where(and(eq(teams.id, teamId), eq(teams.status, "submitted")))
    .returning({ id: teams.id });

  return updated.length === 1;
};

// Today's team cancellation, shared by the captain's cancel and the registration close check, so
// both leave the team in forming with its joined members. The caller holds the participation lock.
export const revertSubmittedTeamToForming = async (
  tx: TransactionClient,
  teamId: string,
  competitionId: string,
  cancellationReason: string,
  mutationAt: Date,
): Promise<TeamRegistrationResult> => {
  const cancelled = await tx
    .update(competitionRegistrations)
    .set({
      status: "cancelled",
      cancelledAt: mutationAt,
      cancellationReason,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        eq(competitionRegistrations.status, "confirmed"),
      ),
    )
    .returning({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      status: competitionRegistrations.status,
    });

  const isForming = await setSubmittedTeamToForming(tx, teamId, mutationAt);

  if (!isForming) {
    throw new TeamError(
      "team_state_conflict",
      "Team state changed during cancellation — reload and retry",
    );
  }

  logger.info("team_registration.cancelled", {
    teamId,
    competitionId,
    cancelledRegistrations: cancelled.length,
  });

  return {
    teamId,
    status: "forming" as const,
    registrations: cancelled,
  };
};

// Captain reverts a submitted team back to forming by cancelling every team-typed
// registration row. The same candidate-cancellation policy as the individual path applies:
// reason required, the paid block conditional on a submitted bukti transfer, institution allow
// toggle, and the cutoff window measured against event_start_at. Gate order is fail-closed:
// captain + submitted-status (ownership/state) before any reason or policy error.
export const cancelTeamRegistration = async (
  callerUserId: string,
  competitionId: string,
  teamId: string,
  cancellationReason: string | null,
  db: Database = getDb(),
  now?: Date,
): Promise<TeamRegistrationResult> => {
  const requestAt = now ?? new Date();
  const team = await loadTeam(teamId, db);
  if (!team) {
    throw new TeamError("team_not_found", "Team not found");
  }
  assertCaptainAccess(team, competitionId, callerUserId);

  if (team.status !== "submitted") {
    throw new TeamError(
      "team_not_submitted",
      "Team is not in a submitted state and cannot be cancelled",
      { currentStatus: team.status },
    );
  }

  // Reason required + bounded (after captain + status gates).
  if (cancellationReason === null || cancellationReason.length === 0) {
    throw new TeamError("cancellation_reason_required", "A cancellation reason is required");
  }
  if (cancellationReason.length > MAX_CANCELLATION_REASON_LENGTH) {
    throw new TeamError(
      "cancellation_reason_too_long",
      `Cancellation reason must be at most ${MAX_CANCELLATION_REASON_LENGTH} characters`,
    );
  }

  const competition = await loadCompetition(competitionId, db);
  if (!competition) {
    throw new TeamError("team_competition_not_found", "Competition not found");
  }

  const cabang = requireTeamEntryCabang(await loadEntryCabang(db, competitionId, team.categoryId));

  // The same conditional the individual cancel path applies, deliberately reached through the same
  // predicate rather than restated. A team pays ONCE, anchored on the captain's row, and the
  // predicate resolves the whole payment group, so a captain cancelling a team whose payment is
  // evidenced is refused for exactly the reason an individual would be, and a team that has
  // transferred nothing keeps the right to disband.
  //
  // Leaving this arm blanket while the individual arm became conditional would mean a captain and
  // a solo entrant on the same competition, both having paid nothing, got different answers.
  // A team with no registration rows at all has no payment and therefore no proof. The anchor
  // lookup is shared with the surface that decides whether to OFFER the cancel control, so the
  // control cannot appear on a team this guard would refuse. It returns any row of the team, not
  // the payment anchor.
  //
  // Asked of the TEAM'S OWN MONEY, never of the competition's current price, for the same reason
  // the individual arm is: a fee lowered to zero would otherwise skip the check against a team
  // whose payment row still carries its original gross amount.
  const anchorRegistrationId = await findAnyTeamRegistrationRow(teamId, db);

  if (anchorRegistrationId !== null && (await hasSubmittedPaymentProof(anchorRegistrationId, db))) {
    throw new TeamError(
      "cancellation_not_supported_for_paid",
      "Pendaftaran tidak dapat dibatalkan setelah bukti transfer dikirim",
    );
  }

  // Institution must allow cancellation.
  if (!competition.allowCancellation) {
    throw new TeamError(
      "cancellation_disabled_by_institution",
      "Cancellation is not enabled for this competition",
    );
  }

  // Freeze the entry count at the registration close. A team is one threshold
  // entry, so reverting a submitted team after this boundary would reopen a terminal decision.
  assertTeamCancellationWindowOpen(competition, cabang.registrationEndAt, requestAt);

  const cancelResult = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, competitionId);
    await lockTeamAsCaptain(tx, teamId, callerUserId);
    const mutationAt = now ?? new Date();
    const lockedCompetition = await loadCompetition(competitionId, tx);
    if (!lockedCompetition) {
      throw new TeamError("team_competition_not_found", "Competition not found");
    }
    const lockedCabang = requireTeamEntryCabang(
      await loadEntryCabang(tx, competitionId, team.categoryId),
    );
    assertTeamCancellationWindowOpen(lockedCompetition, lockedCabang.registrationEndAt, mutationAt);

    // Read again under the payment's row lock. The read above runs before this transaction, so a
    // proof sent after it would land on a registration this withdrawal cancels. Here, a proof whose
    // upload holds the row is committed before this read, and an upload that waits behind this
    // withdrawal finds the registration cancelled.
    const lockedAnchorRegistrationId =
      anchorRegistrationId === null
        ? null
        : await lockPaymentGroupAnchorRow(anchorRegistrationId, tx);

    if (
      lockedAnchorRegistrationId !== null &&
      (await hasSubmittedPaymentProof(lockedAnchorRegistrationId, tx))
    ) {
      throw new TeamError(
        "cancellation_not_supported_for_paid",
        "Pendaftaran tidak dapat dibatalkan setelah bukti transfer dikirim",
      );
    }

    return revertSubmittedTeamToForming(tx, teamId, competitionId, cancellationReason, mutationAt);
  });

  for (const reg of cancelResult.registrations) {
    finishAfterResponse(
      enqueueRegistrationCancelled({
        registrationId: reg.id,
        studentId: reg.studentId,
        competitionId,
        registrationType: "team",
      }).catch((err: unknown) => {
        logger.warn("registration.cancelled.enqueue_failed", {
          registrationId: reg.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }),
    );
  }

  return cancelResult;
};
