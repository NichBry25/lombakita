// Reads across four table groups:
//   1. competitions + competitionRegistrations — main data and institution ownership verification
//   2. teams + teamMemberships + users + userProfiles — participant identity and team info
//   3. competitionSubmissions — submission presence
//   4. teamInvitations: the teammates of a registered free team who have not joined, never an address
// Access invariant: competitions.institution_id must equal institutionId before any data is returned.
// Cross-institution competitionId (IDOR) collapses to an empty result — same no-leak pattern as
// assertCompetitionInInstitution in competition-service.ts.

import { and, asc, desc, eq, gt, ilike, inArray, not, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/server/db/client";
import {
  competitions,
  competitionRegistrations,
  competitionSubmissions,
  teams,
  teamMemberships,
  teamInvitations,
  userProfiles,
  users,
  type CompetitionRegistrationReviewStatus,
} from "@/server/db/schema";
import { REMOVED_BY_HOST_CANCELLATION_REASON } from "@/lib/finance/registration-cancellation";
import {
  participantConfirmedEntryCountSql,
  participantEntryCountSql,
} from "@/server/competitions/competition-participation-service";
import {
  isPublishedAndNotCancelledOrDeleted,
  registeredTeamCondition,
} from "@/server/teams/registered-team";
import { teamCabangIsPaidSql } from "@/server/teams/team-cabang";
import {
  entryHasRequestedDocumentSql,
  entryHasSucceededPaymentSql,
  registrationIsReplacedSql,
} from "@/server/participants/entry-status-sql";
import { assertServerOnly } from "@/server/runtime/assert-server-only";
import { holdsEntryInCompetition } from "@/server/participants/competition-entry-reads";

assertServerOnly("server/participants/participant-service");

export const PARTICIPANTS_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

const resolvePage = (raw: number | undefined): number => {
  if (!raw || !Number.isFinite(raw) || raw < 1) return 1;
  return Math.floor(raw);
};

const resolveLimit = (raw: number | undefined): number => {
  if (!raw || !Number.isFinite(raw) || raw < 1) return PARTICIPANTS_PAGE_SIZE;
  return Math.min(raw, MAX_PAGE_SIZE);
};

export type SubmissionView = {
  exists: boolean;
  submittedAt: string | null;
};

export type ParticipantRecord = {
  registrationId: string;
  registrationType: "individual" | "team";
  status: "confirmed" | "cancelled" | "pending_payment";
  // A cancelled row the host removed, shown apart from one that was cancelled.
  removedByHost: boolean;
  // not_required unless the list names a paid cabang through cabangIsPaid.
  paymentState: "not_required" | "paid" | "unpaid";
  registeredAt: string;
  candidate: { userId: string; displayName: string | null; username: string } | null;
  team: {
    teamId: string;
    teamName: string;
    captainDisplayName: string | null;
    activeMemberCount: number;
    members: Array<{
      userId: string;
      displayName: string | null;
      username: string;
      isCaptain: boolean;
      accountDeleted: boolean;
    }>;
    // Invites of a registered free team not yet answered. A null username is an invite to an email
    // with no account, and the address is never read.
    pendingTeammates: Array<{ invitationId: string; username: string | null }>;
  } | null;
  submission: SubmissionView | null;
  // Institution-internal review state — never returned to candidates.
  internalReviewStatus: CompetitionRegistrationReviewStatus;
  internalNotes: string | null;
};

type JudgingField = "submission" | "internalReviewStatus" | "internalNotes";

// What a host who holds an entry in the competition reads of another entrant.
export type EntrantHostParticipantRecord = Omit<ParticipantRecord, JudgingField>;

// A listed row carries the judging fields only for a host who holds no entry.
export type ListedParticipant = EntrantHostParticipantRecord &
  Partial<Pick<ParticipantRecord, JudgingField>>;

export type ParticipantListFilters = {
  status?: "all" | "confirmed" | "cancelled";
  type?: "all" | "individual" | "team";
  categoryId?: string;
  q?: string;
  payment?: "all" | "paid" | "unpaid";
  documents?: "all" | "missing";
  reviewStatus?: "all" | CompetitionRegistrationReviewStatus;
  cabangIsPaid?: boolean;
  // Leaves out a cancelled row that a later registration of the same entry stands for.
  leaveOutReplaced?: boolean;
  page?: number;
  limit?: number;
};

export type ParticipantCounts = {
  total: number;
  confirmed: number;
  // Cancelled rows the host did not remove. Removed rows are counted apart.
  cancelled: number;
  removed: number;
  withSubmissions: number;
};

export type ParticipantListResult = {
  participants: ListedParticipant[];
  pagination: { page: number; limit: number; totalPages: number; totalCount: number };
  counts: ParticipantCounts;
};

const wasRemovedByHost = (row: { status: string; cancellationReason: string | null }): boolean =>
  row.status === "cancelled" && row.cancellationReason === REMOVED_BY_HOST_CANCELLATION_REASON;

const toISOOrNull = (val: Date | string | null | undefined): string | null => {
  if (val == null) return null;
  return val instanceof Date ? val.toISOString() : String(val);
};

const toISO = (val: Date | string | null | undefined): string =>
  val instanceof Date ? val.toISOString() : String(val ?? "");

// An allow list: a field added to ParticipantRecord stays hidden until it is named here.
const toEntrantHostRecord = (record: ParticipantRecord): EntrantHostParticipantRecord => ({
  registrationId: record.registrationId,
  registrationType: record.registrationType,
  status: record.status,
  removedByHost: record.removedByHost,
  paymentState: record.paymentState,
  registeredAt: record.registeredAt,
  candidate: record.candidate,
  team: record.team,
});

const EMPTY_COUNTS: ParticipantCounts = {
  total: 0,
  confirmed: 0,
  cancelled: 0,
  removed: 0,
  withSubmissions: 0,
};

const EMPTY_RESULT: ParticipantListResult = {
  participants: [],
  pagination: { page: 1, limit: PARTICIPANTS_PAGE_SIZE, totalPages: 0, totalCount: 0 },
  counts: EMPTY_COUNTS,
};

const loadPendingTeammatesByTeam = async (
  db: Database,
  teamIds: string[],
  now: Date,
): Promise<Map<string, Array<{ invitationId: string; username: string | null }>>> => {
  const rows = await db
    .select({
      teamId: teamInvitations.teamId,
      invitationId: teamInvitations.id,
      username: users.username,
    })
    .from(teamInvitations)
    .innerJoin(teams, eq(teams.id, teamInvitations.teamId))
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .leftJoin(users, eq(users.id, teamInvitations.targetUserId))
    .where(
      and(
        inArray(teamInvitations.teamId, teamIds),
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
        gt(teamInvitations.expiresAt, now),
        registeredTeamCondition(),
        not(teamCabangIsPaidSql()),
      ),
    )
    .orderBy(teamInvitations.createdAt);

  const pendingByTeam = new Map<string, Array<{ invitationId: string; username: string | null }>>();
  for (const row of rows) {
    const teammates = pendingByTeam.get(row.teamId) ?? [];
    teammates.push({ invitationId: row.invitationId, username: row.username });
    pendingByTeam.set(row.teamId, teammates);
  }
  return pendingByTeam;
};

/**
 * Whether the registration belongs to the competition and the competition to the institution. It
 * reads nothing else about the registration.
 */
export const hasRegistrationInCompetition = async (
  institutionId: string,
  competitionId: string,
  registrationId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [row] = await db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(
      and(
        eq(competitionRegistrations.id, registrationId),
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitions.institutionId, institutionId),
      ),
    )
    .limit(1);
  return row !== undefined;
};

/**
 * One page of a competition's entrants. A reader who holds an entry in the competition gets no
 * judging field, and the reviewStatus and documents filters do nothing for them.
 */
export const listCompetitionParticipants = async (
  institutionId: string,
  actorUserId: string,
  competitionId: string,
  filters: ParticipantListFilters,
  db: Database = getDb(),
): Promise<ParticipantListResult> => {
  // Ownership check: collapse to empty result on mismatch (no info leak).
  const [comp] = await db
    .select({
      id: competitions.id,
      status: competitions.status,
      cancelledAt: competitions.cancelledAt,
      deletedAt: competitions.deletedAt,
    })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), eq(competitions.institutionId, institutionId)))
    .limit(1);

  if (!comp) return EMPTY_RESULT;
  const readerIsEntrant = await holdsEntryInCompetition(db, actorUserId, competitionId);

  const showsPendingTeammates = isPublishedAndNotCancelledOrDeleted(comp);

  const page = resolvePage(filters.page);
  const limit = resolveLimit(filters.limit);
  const offset = (page - 1) * limit;

  // Aliases for the two user + profile joins (candidate and captain).
  const candidateUser = alias(users, "candidate_user");
  const candidateProfile = alias(userProfiles, "candidate_profile");
  const captainUser = alias(users, "captain_user");
  const captainProfile = alias(userProfiles, "captain_profile");

  // The competition and cabang scope shared by the page, its count and the aggregate counts.
  const scopeConditions: SQL[] = [eq(competitionRegistrations.competitionId, competitionId)];
  if (filters.categoryId) {
    scopeConditions.push(eq(competitionRegistrations.categoryId, filters.categoryId));
  }

  // Build filtered WHERE for the paginated query.
  const conditions: SQL[] = [...scopeConditions];
  if (filters.status && filters.status !== "all") {
    conditions.push(eq(competitionRegistrations.status, filters.status));
  }
  if (filters.type && filters.type !== "all") {
    conditions.push(eq(competitionRegistrations.registrationType, filters.type));
  }
  // For team registrations, surface only the captain's row so each team appears once.
  // Individual rows are always included; team rows only when student_id = teams.captain_id.
  const captainOnlyForTeams = or(
    eq(competitionRegistrations.registrationType, "individual"),
    eq(competitionRegistrations.studentId, teams.captainId),
  );
  if (captainOnlyForTeams) conditions.push(captainOnlyForTeams);
  if (filters.leaveOutReplaced) conditions.push(not(registrationIsReplacedSql()));
  const searchTerm = filters.q?.trim();
  if (searchTerm) {
    const term = `%${searchTerm}%`;
    const matchesSearch = or(
      ilike(candidateProfile.displayName, term),
      ilike(candidateUser.username, term),
      ilike(teams.name, term),
    );
    if (matchesSearch) conditions.push(matchesSearch);
  }
  if (filters.payment === "paid") conditions.push(entryHasSucceededPaymentSql());
  if (filters.payment === "unpaid") conditions.push(not(entryHasSucceededPaymentSql()));
  // Both filters would tell an entrant what they hide from them through which rows stay.
  const documentsFilter = readerIsEntrant ? "all" : filters.documents;
  const reviewStatusFilter = readerIsEntrant ? "all" : filters.reviewStatus;
  if (documentsFilter === "missing") conditions.push(entryHasRequestedDocumentSql());
  if (reviewStatusFilter && reviewStatusFilter !== "all") {
    conditions.push(eq(competitionRegistrations.internalReviewStatus, reviewStatusFilter));
  }
  const whereClause = and(...conditions)!;

  // Run paginated data + aggregate counts in parallel.
  // Inner async IIFE creates chain for page data (call #1) then page count (call #2) synchronously
  // before yielding. The outer Promise.all's second argument creates the aggregate counts chain
  // (call #3) after the IIFE has started. Batch team member count runs after (call #4 if needed).
  const [pageResult, countsRows] = await Promise.all([
    (async () => {
      const [dataRows, countRows] = await Promise.all([
        db
          .select({
            registrationId: competitionRegistrations.id,
            registrationType: competitionRegistrations.registrationType,
            status: competitionRegistrations.status,
            cancellationReason: competitionRegistrations.cancellationReason,
            registeredAt: competitionRegistrations.registeredAt,
            internalReviewStatus: competitionRegistrations.internalReviewStatus,
            internalNotes: competitionRegistrations.internalNotes,
            teamId: competitionRegistrations.teamId,
            candidateUserId: candidateUser.id,
            candidateDisplayName: candidateProfile.displayName,
            candidateUsername: candidateUser.username,
            teamName: teams.name,
            entryPaid: entryHasSucceededPaymentSql(),
            captainDisplayName: captainProfile.displayName,
            submissionRegistrationId: competitionSubmissions.registrationId,
            submissionSubmittedAt: competitionSubmissions.submittedAt,
          })
          .from(competitionRegistrations)
          .leftJoin(candidateUser, eq(candidateUser.id, competitionRegistrations.studentId))
          .leftJoin(candidateProfile, eq(candidateProfile.userId, candidateUser.id))
          .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
          .leftJoin(captainUser, eq(captainUser.id, teams.captainId))
          .leftJoin(captainProfile, eq(captainProfile.userId, captainUser.id))
          .leftJoin(
            competitionSubmissions,
            eq(competitionSubmissions.registrationId, competitionRegistrations.id),
          )
          .where(whereClause)
          .orderBy(desc(competitionRegistrations.registeredAt), asc(competitionRegistrations.id))
          .limit(limit)
          .offset(offset),

        db
          .select({ count: sql<number>`COUNT(*)::int` })
          .from(competitionRegistrations)
          .leftJoin(candidateUser, eq(candidateUser.id, competitionRegistrations.studentId))
          .leftJoin(candidateProfile, eq(candidateProfile.userId, candidateUser.id))
          .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId))
          .where(whereClause),
      ]);
      return { dataRows, totalCount: dataRows.length > 0 ? (countRows[0]?.count ?? 0) : 0 };
    })(),

    // Aggregate counts — always full competition, no filter params applied.
    db
      .select({
        total: participantEntryCountSql,
        confirmed: participantConfirmedEntryCountSql,
        cancelled: sql<number>`COUNT(*) FILTER (WHERE ${competitionRegistrations.status} = 'cancelled' AND ${competitionRegistrations.cancellationReason} IS DISTINCT FROM ${REMOVED_BY_HOST_CANCELLATION_REASON})::int`,
        removed: sql<number>`COUNT(*) FILTER (WHERE ${competitionRegistrations.status} = 'cancelled' AND ${competitionRegistrations.cancellationReason} = ${REMOVED_BY_HOST_CANCELLATION_REASON})::int`,
        withSubmissions: sql<number>`COUNT(DISTINCT ${competitionSubmissions.registrationId})::int`,
      })
      .from(competitionRegistrations)
      .leftJoin(
        competitionSubmissions,
        eq(competitionSubmissions.registrationId, competitionRegistrations.id),
      )
      .where(and(...scopeConditions)),
  ]);

  const { dataRows, totalCount } = pageResult;
  const countsRow = countsRows[0];

  // Batch-fetch active team members with user info — one query for all teams on this page.
  const teamIds = dataRows
    .filter((r) => r.registrationType === "team" && r.teamId != null)
    .map((r) => r.teamId as string);

  type TeamMemberRow = {
    teamId: string;
    userId: string;
    displayName: string | null;
    username: string;
    isCaptain: boolean;
    accountDeleted: boolean;
  };
  const membersByTeam = new Map<string, TeamMemberRow[]>();
  if (teamIds.length > 0) {
    const memberRows = await db
      .select({
        teamId: teamMemberships.teamId,
        userId: users.id,
        displayName: userProfiles.displayName,
        username: users.username,
        accountStatus: users.status,
        captainId: teams.captainId,
      })
      .from(teamMemberships)
      .innerJoin(users, eq(users.id, teamMemberships.userId))
      .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
      .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
      .where(and(inArray(teamMemberships.teamId, teamIds), eq(teamMemberships.status, "active")));
    for (const m of memberRows) {
      const list = membersByTeam.get(m.teamId) ?? [];
      list.push({
        teamId: m.teamId,
        userId: m.userId,
        displayName: m.displayName ?? null,
        username: m.username ?? "",
        isCaptain: m.userId === m.captainId,
        accountDeleted: m.accountStatus === "deactivated",
      });
      membersByTeam.set(m.teamId, list);
    }
  }

  const pendingByTeam =
    showsPendingTeammates && teamIds.length > 0
      ? await loadPendingTeammatesByTeam(db, teamIds, new Date())
      : new Map<string, Array<{ invitationId: string; username: string | null }>>();

  const paymentStateOf = (entryPaid: boolean): ParticipantRecord["paymentState"] => {
    if (!filters.cabangIsPaid) return "not_required";
    return entryPaid ? "paid" : "unpaid";
  };

  // Map raw DB rows to the ParticipantRecord shape.
  const participants: ParticipantRecord[] = dataRows.map((row) => {
    const paymentState = paymentStateOf(row.entryPaid);
    const submission: SubmissionView | null =
      row.submissionRegistrationId != null
        ? {
            exists: true,
            submittedAt: toISOOrNull(row.submissionSubmittedAt),
          }
        : null;

    if (row.registrationType === "team") {
      const members = membersByTeam.get(row.teamId!) ?? [];
      return {
        registrationId: row.registrationId,
        registrationType: "team",
        status: row.status,
        removedByHost: wasRemovedByHost(row),
        paymentState,
        registeredAt: toISO(row.registeredAt),
        candidate: null,
        team: {
          teamId: row.teamId!,
          teamName: row.teamName ?? "",
          captainDisplayName: row.captainDisplayName ?? null,
          activeMemberCount: members.length,
          members,
          pendingTeammates: pendingByTeam.get(row.teamId!) ?? [],
        },
        submission,
        internalReviewStatus: row.internalReviewStatus,
        internalNotes: row.internalNotes,
      };
    }

    return {
      registrationId: row.registrationId,
      registrationType: "individual",
      status: row.status,
      removedByHost: wasRemovedByHost(row),
      paymentState,
      registeredAt: toISO(row.registeredAt),
      candidate: {
        userId: row.candidateUserId ?? "",
        displayName: row.candidateDisplayName ?? null,
        username: row.candidateUsername ?? "",
      },
      team: null,
      submission,
      internalReviewStatus: row.internalReviewStatus,
      internalNotes: row.internalNotes,
    };
  });

  const totalCountNum = Number(totalCount ?? 0);

  return {
    participants: readerIsEntrant ? participants.map(toEntrantHostRecord) : participants,
    pagination: {
      page,
      limit,
      totalPages: totalCountNum > 0 ? Math.ceil(totalCountNum / limit) : 0,
      totalCount: totalCountNum,
    },
    counts: {
      total: countsRow?.total ?? 0,
      confirmed: countsRow?.confirmed ?? 0,
      cancelled: countsRow?.cancelled ?? 0,
      removed: countsRow?.removed ?? 0,
      withSubmissions: countsRow?.withSubmissions ?? 0,
    },
  };
};
