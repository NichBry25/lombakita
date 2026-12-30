import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/participants/participant-removal-service");

import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { REMOVED_BY_HOST_CANCELLATION_REASON } from "@/lib/finance/registration-cancellation";
import { foldPaymentEvents } from "@/lib/finance/payment-state";
import { getDb, type Database } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/pg-error-code";
import {
  competitionParticipantRemovals,
  competitionRegistrations,
  competitions,
  financePaymentEvents,
  financePayments,
  institutionAuditLogs,
  institutions,
  teamMemberships,
  teams,
  userProfiles,
  users,
  type CompetitionRegistrationStatus,
  type ParticipantRemovalScope,
  type TeamMembershipRole,
} from "@/server/db/schema";
import {
  enqueueParticipantRemovalUndone,
  enqueueParticipantRemoved,
  enqueueTeamCaptainChanged,
} from "@/server/async/enqueue";
import { enqueueQuietly } from "@/server/async/enqueue-quietly";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import { isCompetitionHost } from "@/server/competitions/competition-access";
import { assertHostHoldsNoEntry } from "@/server/participants/competition-entry-reads";
import { ownsCompetition } from "@/server/participants/export-service";
import { loadEntryCabang, type EntryCabang } from "@/server/competitions/hosted-cabang-store";
import {
  hasSubmittedPaymentProof,
  hasTransferAwaitingReviewOnPlace,
  hasUnverifiedChargeablePayment,
  loadProofSenderUserIds,
  lockPaymentGroupAnchorRow,
  lockRegistrationRow,
  resolvePaymentGroupRegistrationIds,
} from "@/server/finance/paid-registration";
import { confirmCabangParticipationIfMinimumMet } from "@/server/competitions/competition-participation-service";
import { changeTeamCaptain } from "@/server/teams/team-captain-change";
import { lockTeamRow } from "@/server/teams/team-row-lock";
import {
  announceCaptainOffersLapsed,
  lapseOpenCaptainOffersFor,
  lapseOpenCaptainOffersOfTeams,
  supersedeOpenCaptainOfferOfTeam,
} from "@/server/teams/team-captain-offer-service";
import {
  ParticipantRemovalError,
  isWithinRemovalUndoWindow,
  removalLeavesTeamBelowMinimum,
  validateRemovalInput,
  type RemovalRequestInput,
} from "@/server/participants/participant-removal-core";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | TransactionClient;

export type RemoveParticipantInput = {
  actorUserId: string;
  institutionId: string;
  competitionId: string;
  registrationId: string;
  reason: string;
  confirmWholeTeam: boolean;
  newCaptainUserId: string | null;
  now: Date;
};

export type UndoParticipantRemovalInput = {
  actorUserId: string;
  institutionId: string;
  competitionId: string;
  registrationId: string;
  now: Date;
};

const REMOVABLE_STATUSES: CompetitionRegistrationStatus[] = ["confirmed", "pending_payment"];

/** Whether a host removed this person from the competition and the removal has not been undone. */
export const isRemovedFromCompetition = async (
  db: DbOrTx,
  userId: string,
  competitionId: string,
): Promise<boolean> => {
  const [row] = await db
    .select({ id: competitionParticipantRemovals.id })
    .from(competitionParticipantRemovals)
    .where(
      and(
        eq(competitionParticipantRemovals.competitionId, competitionId),
        eq(competitionParticipantRemovals.removedUserId, userId),
        isNull(competitionParticipantRemovals.undoneAt),
      ),
    )
    .limit(1);

  return row !== undefined;
};

type RemovalCompetition = {
  status: "draft" | "published" | "archived";
  cancelledAt: Date | null;
  frozenAt: Date | null;
  dateCheckRequiredAt: Date | null;
  eventStartAt: Date | null;
};

const loadCompetitionForRemoval = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<RemovalCompetition> => {
  const [row] = await tx
    .select({
      status: competitions.status,
      cancelledAt: competitions.cancelledAt,
      frozenAt: competitions.frozenAt,
      dateCheckRequiredAt: competitions.dateCheckRequiredAt,
      eventStartAt: competitions.eventStartAt,
    })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), isNull(competitions.deletedAt)))
    .limit(1);

  if (!row) throw new ParticipantRemovalError("participant_removal_not_found");
  return row;
};

const isCompetitionOpenToHostChanges = (competition: RemovalCompetition): boolean =>
  competition.status === "published" &&
  competition.cancelledAt === null &&
  competition.frozenAt === null &&
  competition.dateCheckRequiredAt === null;

const assertCompetitionAllowsRemoval = (competition: RemovalCompetition, now: Date): void => {
  if (!isCompetitionOpenToHostChanges(competition)) {
    throw new ParticipantRemovalError("participant_removal_unavailable");
  }
  if (competition.eventStartAt !== null && now.getTime() >= competition.eventStartAt.getTime()) {
    throw new ParticipantRemovalError("participant_removal_closed");
  }
};

const holdsPlaceInCompetition = async (
  tx: TransactionClient,
  userId: string,
  competitionId: string,
  categoryId?: string,
): Promise<boolean> => {
  const [ownRegistration] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.studentId, userId),
        ne(competitionRegistrations.status, "cancelled"),
        categoryId === undefined ? undefined : eq(competitionRegistrations.categoryId, categoryId),
      ),
    )
    .limit(1);
  if (ownRegistration) return true;

  const [teamPlace] = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .where(
      and(
        eq(teamMemberships.userId, userId),
        eq(teamMemberships.status, "active"),
        eq(teams.competitionId, competitionId),
        ne(teams.status, "cancelled"),
        categoryId === undefined ? undefined : eq(teams.categoryId, categoryId),
      ),
    )
    .limit(1);

  return teamPlace !== undefined;
};

type RemovalTarget = {
  id: string;
  studentId: string;
  teamId: string | null;
  categoryId: string;
};

const loadRemovalTarget = async (
  tx: TransactionClient,
  input: RemoveParticipantInput,
): Promise<RemovalTarget> => {
  const [row] = await tx
    .select({
      id: competitionRegistrations.id,
      studentId: competitionRegistrations.studentId,
      teamId: competitionRegistrations.teamId,
      categoryId: competitionRegistrations.categoryId,
    })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(
      and(
        eq(competitionRegistrations.id, input.registrationId),
        eq(competitionRegistrations.competitionId, input.competitionId),
        eq(competitions.institutionId, input.institutionId),
      ),
    )
    .limit(1);

  if (!row) throw new ParticipantRemovalError("participant_removal_not_found");
  return row;
};

type PlannedRow = {
  registrationId: string;
  userId: string;
  status: CompetitionRegistrationStatus;
  membershipRole: TeamMembershipRole | null;
};

type ActiveMembership = { userId: string; role: TeamMembershipRole };

type SubmittedTeam = { id: string; captainId: string };

type CaptainHandOver = { newCaptainUserId: string; newCaptainRegistrationId: string };

type RemovalPlan = {
  scope: ParticipantRemovalScope;
  rows: PlannedRow[];
  team: SubmittedTeam | null;
  removesWholeTeam: boolean;
  removedMembershipUserIds: string[];
  handOver: CaptainHandOver | null;
};

const loadRemovableRow = async (
  tx: TransactionClient,
  registrationId: string,
): Promise<PlannedRow> => {
  const [row] = await tx
    .select({
      registrationId: competitionRegistrations.id,
      userId: competitionRegistrations.studentId,
      status: competitionRegistrations.status,
    })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.id, registrationId),
        inArray(competitionRegistrations.status, REMOVABLE_STATUSES),
      ),
    )
    .limit(1);

  if (!row) throw new ParticipantRemovalError("participant_removal_conflict");
  return { ...row, membershipRole: null };
};

const loadSubmittedTeam = async (tx: TransactionClient, teamId: string): Promise<SubmittedTeam> => {
  const [team] = await tx
    .select({ id: teams.id, captainId: teams.captainId, status: teams.status })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);

  if (!team || team.status !== "submitted") {
    throw new ParticipantRemovalError("participant_removal_conflict");
  }
  return { id: team.id, captainId: team.captainId };
};

const loadActiveMemberships = async (
  tx: TransactionClient,
  teamId: string,
): Promise<ActiveMembership[]> => {
  return tx
    .select({ userId: teamMemberships.userId, role: teamMemberships.role })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.status, "active")));
};

// The members whose account is not deleted: the ones who still make up the team.
const loadLiveMemberUserIds = async (tx: TransactionClient, teamId: string): Promise<string[]> => {
  const members = await tx
    .select({ userId: teamMemberships.userId })
    .from(teamMemberships)
    .innerJoin(users, eq(users.id, teamMemberships.userId))
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.status, "active"),
        ne(users.status, "deactivated"),
      ),
    );
  return members.map((member) => member.userId);
};

const loadRemovableTeamRows = async (
  tx: TransactionClient,
  teamId: string,
  members: ActiveMembership[],
): Promise<PlannedRow[]> => {
  const rows = await tx
    .select({
      registrationId: competitionRegistrations.id,
      userId: competitionRegistrations.studentId,
      status: competitionRegistrations.status,
    })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        inArray(competitionRegistrations.status, REMOVABLE_STATUSES),
      ),
    );

  const roleByUser = new Map(members.map((member) => [member.userId, member.role]));
  return rows.map((row) => ({ ...row, membershipRole: roleByUser.get(row.userId) ?? "member" }));
};

const assertPaymentAllowsRemovingAlone = async (
  tx: TransactionClient,
  target: RemovalTarget,
  isCaptain: boolean,
  anchorRegistrationId: string | null,
): Promise<void> => {
  const anchorsThePayment = isCaptain || anchorRegistrationId === target.id;
  if (!anchorsThePayment) return;

  if (await hasUnverifiedChargeablePayment(target.id, tx)) {
    throw new ParticipantRemovalError("team_removal_captain_payment_open");
  }
};

const planCaptainHandOver = (
  remainingLiveUserIds: string[],
  rows: PlannedRow[],
  newCaptainUserId: string | null,
): CaptainHandOver => {
  if (newCaptainUserId === null) {
    throw new ParticipantRemovalError("team_removal_new_captain_required");
  }

  const isRemainingLiveMember = remainingLiveUserIds.includes(newCaptainUserId);
  const newCaptainRow = rows.find((row) => row.userId === newCaptainUserId);
  if (!isRemainingLiveMember || !newCaptainRow) {
    throw new ParticipantRemovalError("team_removal_new_captain_invalid");
  }

  return { newCaptainUserId, newCaptainRegistrationId: newCaptainRow.registrationId };
};

const planTeamRemoval = async (
  tx: TransactionClient,
  target: RemovalTarget & { teamId: string },
  cabang: EntryCabang,
  request: RemovalRequestInput,
  anchorRegistrationId: string | null,
): Promise<RemovalPlan> => {
  const team = await loadSubmittedTeam(tx, target.teamId);
  const members = await loadActiveMemberships(tx, team.id);
  const rows = await loadRemovableTeamRows(tx, team.id, members);
  const targetRow = rows.find((row) => row.registrationId === target.id);
  if (!targetRow) throw new ParticipantRemovalError("participant_removal_conflict");

  if (request.confirmWholeTeam) {
    return {
      scope: "team",
      rows,
      team,
      removesWholeTeam: true,
      removedMembershipUserIds: members.map((member) => member.userId),
      handOver: null,
    };
  }

  const liveUserIds = await loadLiveMemberUserIds(tx, team.id);
  const remainingLiveUserIds = liveUserIds.filter((userId) => userId !== target.studentId);
  if (removalLeavesTeamBelowMinimum(remainingLiveUserIds.length, cabang.minTeamSize)) {
    throw new ParticipantRemovalError("team_removal_needs_whole_team");
  }

  const isCaptain = team.captainId === target.studentId;
  await assertPaymentAllowsRemovingAlone(tx, target, isCaptain, anchorRegistrationId);

  const handOver = isCaptain
    ? planCaptainHandOver(remainingLiveUserIds, rows, request.newCaptainUserId)
    : null;
  if (!isCaptain && request.newCaptainUserId !== null) {
    throw new ParticipantRemovalError("team_removal_new_captain_invalid");
  }

  return {
    scope: "team_member",
    rows: [targetRow],
    team,
    removesWholeTeam: false,
    removedMembershipUserIds: [target.studentId],
    handOver,
  };
};

const planRemoval = async (
  tx: TransactionClient,
  target: RemovalTarget,
  cabang: EntryCabang,
  request: RemovalRequestInput,
  anchorRegistrationId: string | null,
): Promise<RemovalPlan> => {
  if (target.teamId === null) {
    if (request.newCaptainUserId !== null) {
      throw new ParticipantRemovalError("team_removal_new_captain_invalid");
    }
    const row = await loadRemovableRow(tx, target.id);
    return {
      scope: "participant",
      rows: [row],
      team: null,
      removesWholeTeam: false,
      removedMembershipUserIds: [],
      handOver: null,
    };
  }

  return planTeamRemoval(
    tx,
    { ...target, teamId: target.teamId },
    cabang,
    request,
    anchorRegistrationId,
  );
};

const cancelRegistrationRowsOrConflict = async (
  tx: TransactionClient,
  rows: PlannedRow[],
  now: Date,
): Promise<void> => {
  const ids = rows.map((row) => row.registrationId);
  const cancelled = await tx
    .update(competitionRegistrations)
    .set({
      status: "cancelled",
      cancelledAt: now,
      cancellationReason: REMOVED_BY_HOST_CANCELLATION_REASON,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        inArray(competitionRegistrations.id, ids),
        inArray(competitionRegistrations.status, REMOVABLE_STATUSES),
      ),
    )
    .returning({ id: competitionRegistrations.id });

  if (cancelled.length !== ids.length) {
    throw new ParticipantRemovalError("participant_removal_conflict");
  }
};

const handOverCaptaincy = async (
  tx: TransactionClient,
  team: SubmittedTeam,
  handOver: CaptainHandOver,
  now: Date,
): Promise<void> => {
  const outcome = await changeTeamCaptain(tx, {
    teamId: team.id,
    fromUserId: team.captainId,
    toUserId: handOver.newCaptainUserId,
    newCaptainRegistrationId: handOver.newCaptainRegistrationId,
  });
  if (outcome === "conflict") {
    throw new ParticipantRemovalError("participant_removal_conflict");
  }

  await supersedeOpenCaptainOfferOfTeam(tx, team.id, now);
};

const removeMembershipsOrConflict = async (
  tx: TransactionClient,
  teamId: string,
  userIds: string[],
): Promise<void> => {
  const removed = await tx
    .update(teamMemberships)
    .set({ status: "removed" })
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        inArray(teamMemberships.userId, userIds),
        eq(teamMemberships.status, "active"),
      ),
    )
    .returning({ id: teamMemberships.id });

  if (removed.length !== userIds.length) {
    throw new ParticipantRemovalError("participant_removal_conflict");
  }
};

const cancelTeamOrConflict = async (tx: TransactionClient, teamId: string): Promise<void> => {
  const cancelled = await tx
    .update(teams)
    .set({ status: "cancelled", updatedAt: sql`now()` })
    .where(and(eq(teams.id, teamId), eq(teams.status, "submitted")))
    .returning({ id: teams.id });

  if (cancelled.length !== 1) {
    throw new ParticipantRemovalError("participant_removal_conflict");
  }
};

// Returns the offers that lapsed because the member they were made to lost the place: the captain
// is told of those after the commit. A whole team that goes takes its offers with it unannounced.
const applyTeamChanges = async (
  tx: TransactionClient,
  plan: RemovalPlan,
  now: Date,
): Promise<string[]> => {
  if (plan.team === null) return [];

  await removeMembershipsOrConflict(tx, plan.team.id, plan.removedMembershipUserIds);
  if (plan.removesWholeTeam) {
    await lapseOpenCaptainOffersOfTeams(tx, [plan.team.id], now);
    await cancelTeamOrConflict(tx, plan.team.id);
    return [];
  }

  const lapsedOfferIds: string[] = [];
  for (const userId of plan.removedMembershipUserIds) {
    lapsedOfferIds.push(...(await lapseOpenCaptainOffersFor(tx, plan.team.id, userId, now)));
  }
  return lapsedOfferIds;
};

const loadDisplayNames = async (
  tx: TransactionClient,
  userIds: string[],
): Promise<Map<string, string>> => {
  const rows = await tx
    .select({
      id: users.id,
      name: sql<string>`coalesce(${userProfiles.displayName}, ${users.username})`,
    })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(inArray(users.id, userIds));

  return new Map(rows.map((row) => [row.id, row.name]));
};

type InsertedRemoval = { removalId: string; userId: string };

const insertRemovalRows = async (
  tx: TransactionClient,
  input: RemoveParticipantInput,
  request: RemovalRequestInput,
  plan: RemovalPlan,
  cabang: EntryCabang,
  removalGroupId: string,
): Promise<InsertedRemoval[]> => {
  const names = await loadDisplayNames(
    tx,
    plan.rows.map((row) => row.userId),
  );
  const removedAfterRegistrationClose =
    cabang.registrationEndAt !== null && input.now.getTime() >= cabang.registrationEndAt.getTime();

  const inserted = await tx
    .insert(competitionParticipantRemovals)
    .values(
      plan.rows.map((row) => ({
        removalGroupId,
        competitionId: input.competitionId,
        teamId: plan.team?.id ?? null,
        registrationId: row.registrationId,
        removedUserId: row.userId,
        removedUserName: names.get(row.userId) ?? row.userId,
        previousStatus: row.status,
        previousMembershipRole: row.membershipRole,
        removedByUserId: input.actorUserId,
        reason: request.reason,
        scope: plan.scope,
        newCaptainUserId:
          row.membershipRole === "captain" ? (plan.handOver?.newCaptainUserId ?? null) : null,
        removedAt: input.now,
        removedAfterRegistrationClose,
      })),
    )
    .returning({
      removalId: competitionParticipantRemovals.id,
      userId: competitionParticipantRemovals.removedUserId,
    });

  return inserted.map((row) => ({ removalId: row.removalId, userId: row.userId as string }));
};

// The payer of a manual transfer is told the money is with the organizer only when a proof was
// ever sent and no row of that payment's group still holds a place on it.
const loadPayersToTellAboutTheirTransfer = async (
  tx: TransactionClient,
  registrationId: string,
): Promise<Set<string>> => {
  if (!(await hasSubmittedPaymentProof(registrationId, tx))) return new Set();

  const groupIds = await resolvePaymentGroupRegistrationIds(registrationId, tx);
  const [stillConfirmed] = await tx
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        inArray(competitionRegistrations.id, groupIds),
        eq(competitionRegistrations.status, "confirmed"),
      ),
    )
    .limit(1);
  if (stillConfirmed) return new Set();

  const payments = await tx
    .select({ id: financePayments.id, payerUserId: financePayments.payerUserId })
    .from(financePayments)
    .where(
      and(
        inArray(financePayments.competitionRegistrationId, groupIds),
        eq(financePayments.origin, "manual_transfer"),
        sql`${financePayments.grossAmount} > 0`,
      ),
    );

  const paymentIds = payments.map((payment) => payment.id);
  const senders = await loadProofSenderUserIds(paymentIds, tx);
  return new Set([...payments.map((payment) => payment.payerUserId), ...senders]);
};

type RemovalOutcome = {
  removalGroupId: string;
  removals: { removalId: string; userId: string; includePaymentSentence: boolean }[];
  captainChange: {
    teamId: string;
    newCaptainUserId: string;
    recipientUserIds: string[];
  } | null;
  lapsedOfferIds: string[];
};

const buildCaptainChange = async (
  tx: TransactionClient,
  plan: RemovalPlan,
): Promise<RemovalOutcome["captainChange"]> => {
  if (plan.team === null || plan.handOver === null) return null;

  const remaining = await loadActiveMemberships(tx, plan.team.id);
  return {
    teamId: plan.team.id,
    newCaptainUserId: plan.handOver.newCaptainUserId,
    recipientUserIds: remaining.map((member) => member.userId),
  };
};

// The account rows a removal or its undo names. A deletion holds its account row FOR UPDATE before it
// writes the registrations, so taking these first makes one side wait while it holds no row the
// other needs. Never FOR UPDATE here: every join holds the participation lock and then waits for
// the account row.
const lockAccountRowsAgainstDeletion = async (
  tx: TransactionClient,
  userIds: string[],
): Promise<void> => {
  await tx
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, userIds))
    .orderBy(asc(users.id))
    .for("key share");
};

const writeRemovalAudit = async (
  tx: TransactionClient,
  input: { actorUserId: string; institutionId: string; competitionId: string },
  action: "participant.removed" | "participant.removal_undone",
  removalGroupId: string,
): Promise<void> => {
  await tx.insert(institutionAuditLogs).values({
    institutionId: input.institutionId,
    actorUserId: input.actorUserId,
    action,
    metadata: { competitionId: input.competitionId, removalGroupId },
  });
};

const removeInsideTransaction = async (
  tx: TransactionClient,
  input: RemoveParticipantInput,
  request: RemovalRequestInput,
): Promise<RemovalOutcome> => {
  const target = await loadRemovalTarget(tx, input);

  // Lock order: the competition's participation lock, the account rows, the team row, then the
  // payment's anchor row. A self-cancel, a payment verdict, the expiry sweep or the close check
  // that took the participation lock or the anchor row first has committed before the reads below.
  await acquireCompetitionParticipationLock(tx, input.competitionId);
  const members = target.teamId === null ? [] : await loadActiveMemberships(tx, target.teamId);
  await lockAccountRowsAgainstDeletion(tx, [
    input.actorUserId,
    target.studentId,
    ...members.map((member) => member.userId),
  ]);
  // A captain offer or a captain-only write that took the team row first has committed before the
  // plan below reads who the captain is.
  if (target.teamId !== null) await lockTeamRow(tx, target.teamId);
  const anchorRegistrationId = await lockPaymentGroupAnchorRow(target.id, tx);

  const competition = await loadCompetitionForRemoval(tx, input.competitionId);
  assertCompetitionAllowsRemoval(competition, input.now);
  const cabang = await loadEntryCabang(tx, input.competitionId, target.categoryId);
  if (cabang === null) throw new ParticipantRemovalError("participant_removal_not_found");
  // DEC-0287 shape: a host who holds a place in the competition removes no one from it.
  if (await holdsPlaceInCompetition(tx, input.actorUserId, input.competitionId)) {
    throw new ParticipantRemovalError("participant_removal_host_participant");
  }
  if (await hasTransferAwaitingReviewOnPlace(target.id, tx)) {
    throw new ParticipantRemovalError("payment_transfer_awaiting_review");
  }

  await confirmCabangParticipationIfMinimumMet(
    tx,
    input.competitionId,
    target.categoryId,
    input.now,
  );

  const plan = await planRemoval(tx, target, cabang, request, anchorRegistrationId);
  // The old captain's row is still live here, so the move of the team's documents reads it.
  if (plan.team !== null && plan.handOver !== null) {
    await handOverCaptaincy(tx, plan.team, plan.handOver, input.now);
  }
  await cancelRegistrationRowsOrConflict(tx, plan.rows, input.now);
  const lapsedOfferIds = await applyTeamChanges(tx, plan, input.now);

  const removalGroupId = randomUUID();
  const inserted = await insertRemovalRows(tx, input, request, plan, cabang, removalGroupId);
  await writeRemovalAudit(tx, input, "participant.removed", removalGroupId);

  const payersToTell = await loadPayersToTellAboutTheirTransfer(tx, target.id);
  const captainChange = await buildCaptainChange(tx, plan);

  return {
    removalGroupId,
    removals: inserted.map((row) => ({
      ...row,
      includePaymentSentence: payersToTell.has(row.userId),
    })),
    captainChange,
    lapsedOfferIds,
  };
};

const announceRemoval = async (outcome: RemovalOutcome): Promise<void> => {
  for (const removal of outcome.removals) {
    await enqueueQuietly("participant.removed", () =>
      enqueueParticipantRemoved({
        removalId: removal.removalId,
        includePaymentSentence: removal.includePaymentSentence,
      }),
    );
  }

  await announceCaptainOffersLapsed(outcome.lapsedOfferIds);

  if (outcome.captainChange === null) return;
  const { teamId, newCaptainUserId, recipientUserIds } = outcome.captainChange;
  for (const recipientUserId of recipientUserIds) {
    await enqueueQuietly("team.captain_changed", () =>
      enqueueTeamCaptainChanged({
        changeId: outcome.removalGroupId,
        teamId,
        recipientUserId,
        newCaptainUserId,
      }),
    );
  }
};

/**
 * A host removes one participant, one team member or a whole team until the event starts. The rows
 * end through the cancelled status with the removed_by_host marker, the person is barred from the
 * competition by the log row, and every payment row stays as it is. Refusals are
 * ParticipantRemovalError.
 */
export const removeParticipant = async (
  input: RemoveParticipantInput,
  db: Database = getDb(),
): Promise<{ removalGroupId: string; removedCount: number }> => {
  const request = validateRemovalInput({
    reason: input.reason,
    confirmWholeTeam: input.confirmWholeTeam,
    newCaptainUserId: input.newCaptainUserId,
  });

  const outcome = await db.transaction((tx) => removeInsideTransaction(tx, input, request));
  await announceRemoval(outcome);

  return { removalGroupId: outcome.removalGroupId, removedCount: outcome.removals.length };
};

export type ParticipantRemovalLogEntry = {
  id: string;
  competitionId: string;
  competitionTitle: string;
  institutionSlug: string;
  competitionSlug: string;
  scope: ParticipantRemovalScope;
  teamName: string | null;
  participantName: string;
  hostName: string | null;
  newCaptainName: string | null;
  reason: string;
  removedAt: Date;
  undoneAt: Date | null;
};

export const PARTICIPANT_REMOVAL_LOG_PAGE_SIZE = 100;

/**
 * The staff read of one competition's log, newest first, one page at a time. The caller gates the
 * role. A page reads one row past its size so that hasMore needs no second count.
 */
export const listParticipantRemovals = async (
  input: { competitionId: string; page: number },
  db: Database = getDb(),
): Promise<{ removals: ParticipantRemovalLogEntry[]; hasMore: boolean }> => {
  const host = alias(users, "removal_host");
  const hostProfile = alias(userProfiles, "removal_host_profile");
  const newCaptain = alias(users, "removal_new_captain");
  const newCaptainProfile = alias(userProfiles, "removal_new_captain_profile");

  const rows = await db
    .select({
      id: competitionParticipantRemovals.id,
      competitionId: competitions.id,
      competitionTitle: competitions.title,
      institutionSlug: institutions.slug,
      competitionSlug: competitions.slug,
      scope: competitionParticipantRemovals.scope,
      teamName: teams.name,
      participantName: competitionParticipantRemovals.removedUserName,
      hostName: sql<string | null>`coalesce(${hostProfile.displayName}, ${host.username})`,
      newCaptainName: sql<
        string | null
      >`coalesce(${newCaptainProfile.displayName}, ${newCaptain.username})`,
      reason: competitionParticipantRemovals.reason,
      removedAt: competitionParticipantRemovals.removedAt,
      undoneAt: competitionParticipantRemovals.undoneAt,
    })
    .from(competitionParticipantRemovals)
    .innerJoin(competitions, eq(competitions.id, competitionParticipantRemovals.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .leftJoin(teams, eq(teams.id, competitionParticipantRemovals.teamId))
    .leftJoin(host, eq(host.id, competitionParticipantRemovals.removedByUserId))
    .leftJoin(hostProfile, eq(hostProfile.userId, host.id))
    .leftJoin(newCaptain, eq(newCaptain.id, competitionParticipantRemovals.newCaptainUserId))
    .leftJoin(newCaptainProfile, eq(newCaptainProfile.userId, newCaptain.id))
    .where(eq(competitionParticipantRemovals.competitionId, input.competitionId))
    .orderBy(
      desc(competitionParticipantRemovals.removedAt),
      desc(competitionParticipantRemovals.id),
    )
    .limit(PARTICIPANT_REMOVAL_LOG_PAGE_SIZE + 1)
    .offset((input.page - 1) * PARTICIPANT_REMOVAL_LOG_PAGE_SIZE);

  return {
    removals: rows.slice(0, PARTICIPANT_REMOVAL_LOG_PAGE_SIZE),
    hasMore: rows.length > PARTICIPANT_REMOVAL_LOG_PAGE_SIZE,
  };
};

type RemovalLogRow = typeof competitionParticipantRemovals.$inferSelect;

const findNewestOpenRemovalGroupId = async (
  tx: TransactionClient,
  input: UndoParticipantRemovalInput,
): Promise<string> => {
  const rows = await tx
    .select({
      removalGroupId: competitionParticipantRemovals.removalGroupId,
      undoneAt: competitionParticipantRemovals.undoneAt,
    })
    .from(competitionParticipantRemovals)
    .innerJoin(competitions, eq(competitions.id, competitionParticipantRemovals.competitionId))
    .where(
      and(
        eq(competitionParticipantRemovals.registrationId, input.registrationId),
        eq(competitionParticipantRemovals.competitionId, input.competitionId),
        eq(competitions.institutionId, input.institutionId),
      ),
    )
    .orderBy(desc(competitionParticipantRemovals.removedAt));

  if (rows.length === 0) throw new ParticipantRemovalError("participant_removal_not_found");

  const open = rows.find((row) => row.undoneAt === null);
  if (!open) throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  return open.removalGroupId;
};

// The anchor is cancelled by the removal, so lockPaymentGroupAnchorRow would find none. The payment
// rows say which row of the group carries the payment.
const lockPaymentAnchorOfRestoredRows = async (
  tx: TransactionClient,
  registrationIds: string[],
): Promise<void> => {
  const groupIds = new Set<string>();
  for (const registrationId of registrationIds) {
    for (const id of await resolvePaymentGroupRegistrationIds(registrationId, tx)) {
      groupIds.add(id);
    }
  }
  if (groupIds.size === 0) return;

  const [anchor] = await tx
    .select({ id: financePayments.competitionRegistrationId })
    .from(financePayments)
    .where(inArray(financePayments.competitionRegistrationId, [...groupIds]))
    .orderBy(desc(financePayments.createdAt))
    .limit(1);

  if (anchor?.id) {
    await lockRegistrationRow(anchor.id, tx);
  }
};

const loadOpenGroupRows = async (
  tx: TransactionClient,
  removalGroupId: string,
): Promise<RemovalLogRow[]> => {
  const rows = await tx
    .select()
    .from(competitionParticipantRemovals)
    .where(eq(competitionParticipantRemovals.removalGroupId, removalGroupId));

  if (rows.length === 0 || rows.some((row) => row.undoneAt !== null)) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }
  return rows;
};

const loadCabangOfRemovalGroup = async (
  tx: TransactionClient,
  rows: RemovalLogRow[],
  competitionId: string,
): Promise<EntryCabang> => {
  const registrationId = rows[0]?.registrationId ?? null;
  if (registrationId === null) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  const [registration] = await tx
    .select({ categoryId: competitionRegistrations.categoryId })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.id, registrationId),
        eq(competitionRegistrations.competitionId, competitionId),
      ),
    )
    .limit(1);
  if (!registration) throw new ParticipantRemovalError("participant_removal_undo_unavailable");

  const cabang = await loadEntryCabang(tx, competitionId, registration.categoryId);
  if (cabang === null) throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  return cabang;
};

const assertRestoredPersonCanHoldAPlace = async (
  tx: TransactionClient,
  row: RemovalLogRow,
  categoryId: string,
): Promise<void> => {
  if (row.removedUserId === null) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  const [account] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, row.removedUserId))
    .limit(1);
  if (!account || account.status !== "active") {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  const holdsPlace = await holdsPlaceInCompetition(
    tx,
    row.removedUserId,
    row.competitionId,
    categoryId,
  );
  const runsTheCompetition = await isCompetitionHost(row.removedUserId, row.competitionId, tx);
  if (holdsPlace || runsTheCompetition) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }
};

const assertPaymentsOfRestoredRowsStillOpen = async (
  tx: TransactionClient,
  rows: RemovalLogRow[],
): Promise<void> => {
  const registrationIds = rows.flatMap((row) => (row.registrationId ? [row.registrationId] : []));
  const groupIds = new Set<string>();
  for (const registrationId of registrationIds) {
    for (const id of await resolvePaymentGroupRegistrationIds(registrationId, tx)) {
      groupIds.add(id);
    }
  }
  if (groupIds.size === 0) return;

  const payments = await tx
    .select({ id: financePayments.id })
    .from(financePayments)
    .where(inArray(financePayments.competitionRegistrationId, [...groupIds]));
  if (payments.length === 0) return;

  const events = await tx
    .select()
    .from(financePaymentEvents)
    .where(
      inArray(
        financePaymentEvents.paymentId,
        payments.map((payment) => payment.id),
      ),
    );

  for (const payment of payments) {
    const own = events.filter((event) => event.paymentId === payment.id);
    const { status } = foldPaymentEvents(own);
    if (status === "expired" || status === "refunded" || status === "failed") {
      throw new ParticipantRemovalError("participant_removal_undo_unavailable");
    }
  }
};

const assertTeamStateAllowsUndo = async (
  tx: TransactionClient,
  rows: RemovalLogRow[],
  cabang: EntryCabang,
): Promise<void> => {
  const [first] = rows;
  if (!first || first.scope === "participant") return;
  if (first.teamId === null) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  const [team] = await tx
    .select({ status: teams.status })
    .from(teams)
    .where(eq(teams.id, first.teamId))
    .limit(1);
  const expectedStatus = first.scope === "team" ? "cancelled" : "submitted";
  if (!team || team.status !== expectedStatus) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  if (first.scope === "team_member" && cabang.maxTeamSize !== null) {
    const active = await loadActiveMemberships(tx, first.teamId);
    if (active.length + rows.length > cabang.maxTeamSize) {
      throw new ParticipantRemovalError("participant_removal_undo_unavailable");
    }
  }
};

const assertUndoAllowed = async (
  tx: TransactionClient,
  rows: RemovalLogRow[],
  competition: RemovalCompetition,
  cabang: EntryCabang,
  now: Date,
): Promise<void> => {
  const [first] = rows;
  if (!first || !isWithinRemovalUndoWindow(first.removedAt, now)) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  // The close can move later after a freeze lift, so only the recorded moment of the removal says
  // whether it came after the close.
  if (rows.some((row) => row.removedAfterRegistrationClose)) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  const registrationCloseHasPassed =
    cabang.registrationEndAt === null || now.getTime() >= cabang.registrationEndAt.getTime();
  if (!isCompetitionOpenToHostChanges(competition) || registrationCloseHasPassed) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  for (const row of rows) {
    await assertRestoredPersonCanHoldAPlace(tx, row, cabang.categoryId);
  }
  await assertPaymentsOfRestoredRowsStillOpen(tx, rows);
  await assertTeamStateAllowsUndo(tx, rows, cabang);
};

const restoreRegistrationRow = async (tx: TransactionClient, row: RemovalLogRow): Promise<void> => {
  if (row.registrationId === null) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  const restored = await tx
    .update(competitionRegistrations)
    .set({
      status: row.previousStatus,
      cancelledAt: null,
      cancellationReason: null,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(competitionRegistrations.id, row.registrationId),
        eq(competitionRegistrations.status, "cancelled"),
        eq(competitionRegistrations.cancellationReason, REMOVED_BY_HOST_CANCELLATION_REASON),
      ),
    )
    .returning({ id: competitionRegistrations.id });

  if (restored.length !== 1) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }
};

// A captain replaced by the hand-over comes back as an ordinary member. A captain of a whole team
// that went comes back as captain, because teams.captain_id never changed.
const restoredRoleOf = (row: RemovalLogRow): TeamMembershipRole => {
  if (row.newCaptainUserId !== null) return "member";
  return row.previousMembershipRole ?? "member";
};

const restoreMembership = async (tx: TransactionClient, row: RemovalLogRow): Promise<void> => {
  if (row.teamId === null || row.removedUserId === null) return;

  const [removedMembership] = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.teamId, row.teamId),
        eq(teamMemberships.userId, row.removedUserId),
        eq(teamMemberships.status, "removed"),
      ),
    )
    .orderBy(desc(teamMemberships.createdAt))
    .limit(1);
  if (!removedMembership) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }

  const restored = await tx
    .update(teamMemberships)
    .set({ status: "active", role: restoredRoleOf(row) })
    .where(and(eq(teamMemberships.id, removedMembership.id), eq(teamMemberships.status, "removed")))
    .returning({ id: teamMemberships.id });
  if (restored.length !== 1) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }
};

const restoreTeamToSubmitted = async (tx: TransactionClient, teamId: string): Promise<void> => {
  const restored = await tx
    .update(teams)
    .set({ status: "submitted", updatedAt: sql`now()` })
    .where(and(eq(teams.id, teamId), eq(teams.status, "cancelled")))
    .returning({ id: teams.id });

  if (restored.length !== 1) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }
};

const markGroupUndone = async (
  tx: TransactionClient,
  input: UndoParticipantRemovalInput,
  removalGroupId: string,
  expectedCount: number,
): Promise<void> => {
  const marked = await tx
    .update(competitionParticipantRemovals)
    .set({ undoneAt: input.now, undoneByUserId: input.actorUserId })
    .where(
      and(
        eq(competitionParticipantRemovals.removalGroupId, removalGroupId),
        isNull(competitionParticipantRemovals.undoneAt),
      ),
    )
    .returning({ id: competitionParticipantRemovals.id });

  if (marked.length !== expectedCount) {
    throw new ParticipantRemovalError("participant_removal_undo_unavailable");
  }
};

type UndoOutcome = { removalGroupId: string; restoredRemovalIds: string[] };

const undoInsideTransaction = async (
  tx: TransactionClient,
  input: UndoParticipantRemovalInput,
): Promise<UndoOutcome> => {
  const removalGroupId = await findNewestOpenRemovalGroupId(tx, input);

  // Same lock order as the removal: the participation lock, the account rows, then the payment's
  // anchor row.
  await acquireCompetitionParticipationLock(tx, input.competitionId);
  // DEC-0287 shape: a host who holds a place in the competition restores no one to it.
  if (await holdsPlaceInCompetition(tx, input.actorUserId, input.competitionId)) {
    throw new ParticipantRemovalError("participant_removal_host_participant");
  }

  const rows = await loadOpenGroupRows(tx, removalGroupId);
  const restoredUserIds = rows.flatMap((row) => (row.removedUserId ? [row.removedUserId] : []));
  await lockAccountRowsAgainstDeletion(tx, [input.actorUserId, ...restoredUserIds]);
  await lockPaymentAnchorOfRestoredRows(
    tx,
    rows.flatMap((row) => (row.registrationId ? [row.registrationId] : [])),
  );

  const competition = await loadCompetitionForRemoval(tx, input.competitionId);
  const cabang = await loadCabangOfRemovalGroup(tx, rows, input.competitionId);
  await assertUndoAllowed(tx, rows, competition, cabang, input.now);

  for (const row of rows) {
    await restoreRegistrationRow(tx, row);
  }
  const [first] = rows;
  if (first?.scope === "team" && first.teamId !== null) {
    await restoreTeamToSubmitted(tx, first.teamId);
  }
  for (const row of rows) {
    await restoreMembership(tx, row);
  }
  await markGroupUndone(tx, input, removalGroupId, rows.length);
  await writeRemovalAudit(tx, input, "participant.removal_undone", removalGroupId);

  return { removalGroupId, restoredRemovalIds: rows.map((row) => row.id) };
};

export type ParticipantRemovalPanelData =
  | { kind: "hidden" }
  | {
      kind: "removable";
      participantName: string;
      teamName: string | null;
      isTeamMember: boolean;
      isCaptain: boolean;
      otherMembers: { userId: string; name: string }[];
    }
  | { kind: "removed"; reason: string; removedAt: Date; canUndo: boolean };

const loadPanelRegistration = async (
  tx: TransactionClient,
  input: { institutionId: string; competitionId: string; registrationId: string },
) => {
  const [row] = await tx
    .select({
      studentId: competitionRegistrations.studentId,
      teamId: competitionRegistrations.teamId,
      status: competitionRegistrations.status,
      cancellationReason: competitionRegistrations.cancellationReason,
    })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(
      and(
        eq(competitionRegistrations.id, input.registrationId),
        eq(competitionRegistrations.competitionId, input.competitionId),
        eq(competitions.institutionId, input.institutionId),
      ),
    )
    .limit(1);
  return row ?? null;
};

const describeRemovedRegistration = async (
  tx: TransactionClient,
  input: { competitionId: string; registrationId: string; now: Date },
  competition: RemovalCompetition,
): Promise<ParticipantRemovalPanelData> => {
  const [removal] = await tx
    .select()
    .from(competitionParticipantRemovals)
    .where(
      and(
        eq(competitionParticipantRemovals.registrationId, input.registrationId),
        isNull(competitionParticipantRemovals.undoneAt),
      ),
    )
    .orderBy(desc(competitionParticipantRemovals.removedAt))
    .limit(1);
  if (!removal) return { kind: "hidden" };

  let canUndo = true;
  try {
    const groupRows = await loadOpenGroupRows(tx, removal.removalGroupId);
    const cabang = await loadCabangOfRemovalGroup(tx, groupRows, input.competitionId);
    await assertUndoAllowed(tx, groupRows, competition, cabang, input.now);
  } catch (error) {
    if (!(error instanceof ParticipantRemovalError)) throw error;
    canUndo = false;
  }

  return { kind: "removed", reason: removal.reason, removedAt: removal.removedAt, canUndo };
};

const describeRemovableRegistration = async (
  tx: TransactionClient,
  registration: { studentId: string; teamId: string | null },
): Promise<ParticipantRemovalPanelData> => {
  const [participantName] = [...(await loadDisplayNames(tx, [registration.studentId])).values()];
  if (registration.teamId === null) {
    return {
      kind: "removable",
      participantName: participantName ?? "",
      teamName: null,
      isTeamMember: false,
      isCaptain: false,
      otherMembers: [],
    };
  }

  const [team] = await tx
    .select({ name: teams.name, captainId: teams.captainId })
    .from(teams)
    .where(eq(teams.id, registration.teamId))
    .limit(1);
  const liveUserIds = await loadLiveMemberUserIds(tx, registration.teamId);
  const otherUserIds = liveUserIds.filter((userId) => userId !== registration.studentId);
  const names = otherUserIds.length > 0 ? await loadDisplayNames(tx, otherUserIds) : new Map();

  return {
    kind: "removable",
    participantName: participantName ?? "",
    teamName: team?.name ?? null,
    isTeamMember: true,
    isCaptain: team?.captainId === registration.studentId,
    otherMembers: otherUserIds.map((userId) => ({ userId, name: names.get(userId) ?? userId })),
  };
};

/**
 * What the host's participant page offers for one registration: the removal action while a removal
 * is allowed, the reason and the undo while a removal stands, nothing otherwise. The page only
 * offers what the service would accept, and the service still decides. Refuses an actor who holds
 * an entry in the competition.
 */
export const getParticipantRemovalPanelData = async (
  input: {
    institutionId: string;
    actorUserId: string;
    competitionId: string;
    registrationId: string;
    now: Date;
  },
  db: Database = getDb(),
): Promise<ParticipantRemovalPanelData> => {
  const ownCompetition = await ownsCompetition(input.institutionId, input.competitionId, db);
  if (!ownCompetition) return { kind: "hidden" };
  await assertHostHoldsNoEntry(
    db,
    input.actorUserId,
    input.competitionId,
    (code) => new ParticipantRemovalError(code),
  );

  return db.transaction(async (tx) => {
    const registration = await loadPanelRegistration(tx, input);
    if (!registration) return { kind: "hidden" } as const;

    const competition = await loadCompetitionForRemoval(tx, input.competitionId);
    const wasRemoved =
      registration.status === "cancelled" &&
      registration.cancellationReason === REMOVED_BY_HOST_CANCELLATION_REASON;
    if (wasRemoved) return describeRemovedRegistration(tx, input, competition);
    if (registration.status === "cancelled") return { kind: "hidden" } as const;

    try {
      assertCompetitionAllowsRemoval(competition, input.now);
    } catch (error) {
      if (error instanceof ParticipantRemovalError) return { kind: "hidden" } as const;
      throw error;
    }
    return describeRemovableRegistration(tx, registration);
  });
};

/** The host's reason for removing this person from the competition while the removal stands, else null. */
export const findOpenRemovalReason = async (
  db: DbOrTx,
  userId: string,
  competitionId: string,
): Promise<string | null> => {
  const [removal] = await db
    .select({ reason: competitionParticipantRemovals.reason })
    .from(competitionParticipantRemovals)
    .where(
      and(
        eq(competitionParticipantRemovals.competitionId, competitionId),
        eq(competitionParticipantRemovals.removedUserId, userId),
        isNull(competitionParticipantRemovals.undoneAt),
      ),
    )
    .orderBy(desc(competitionParticipantRemovals.removedAt))
    .limit(1);

  return removal?.reason ?? null;
};

/**
 * A host takes a removal back: within 24 hours of the removal, before the registration close, and
 * while the competition, the people and the team are still as the removal left them. One undo
 * restores the whole removal group. Refusals are ParticipantRemovalError.
 */
export const undoParticipantRemoval = async (
  input: UndoParticipantRemovalInput,
  db: Database = getDb(),
): Promise<{ removalGroupId: string; restoredCount: number }> => {
  let outcome: UndoOutcome;
  try {
    outcome = await db.transaction((tx) => undoInsideTransaction(tx, input));
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      throw new ParticipantRemovalError("participant_removal_undo_unavailable");
    }
    throw error;
  }

  for (const removalId of outcome.restoredRemovalIds) {
    await enqueueQuietly("participant.removal_undone", () =>
      enqueueParticipantRemovalUndone({ removalId }),
    );
  }

  return {
    removalGroupId: outcome.removalGroupId,
    restoredCount: outcome.restoredRemovalIds.length,
  };
};
