import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-service");

import { and, eq, inArray, isNull, ne, sql, type SQL } from "drizzle-orm";
import { LEGAL_DOCUMENT } from "@/config/company";
import { logger } from "@/lib/logger";
import { INSTITUTION_SUSPENDED_REGISTRATION_MESSAGE } from "@/lib/errors/error-copy";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitions,
  teamInvitations,
  teamMemberships,
  teams,
  userProfiles,
  users,
  type CompetitionRegistrationReviewStatus,
  type TeamInvitationStatus,
} from "@/server/db/schema";
import {
  generateRawToken,
  hashToken,
  parseTeamCreateInput,
  parseTeamInviteCreateInput,
  parseTeamUpdateInput,
  TeamError,
  type TeamRecord,
  type TeamRosterEntry,
  type TeamWithRoster,
} from "@/server/teams/team-core";
import {
  classifyInviteIdentifier,
  resolveInviteRecipient,
} from "@/server/invitations/invite-resolution";
import {
  enqueueRegistrationConfirmed,
  enqueueTeamInvitationDispatch,
} from "@/server/async/enqueue";
import { recordOrganizerActivityQuietly } from "@/server/notifications/organizer-activity-batch";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import {
  assertCompetitionIsHosted,
  assertCompetitionTakesNewParticipantsUnderLock,
  assertInstitutionNotSuspended,
  isCompetitionHost,
  type CompetitionChannel,
} from "@/server/competitions/competition-access";
import { CompetitionError } from "@/server/competitions/competition-core";
import {
  loadEntryCabang,
  resolveRequestedCabang,
  type EntryCabang,
} from "@/server/competitions/hosted-cabang-store";
import {
  askRequiredDocumentsForRegistrations,
  notifyRegistrantsOfRequiredDocuments,
  type AskRequiredDocumentsResult,
} from "@/server/registration-documents/registration-document-service";
import { isRegistrationEndPast } from "@/lib/competitions/competition-timeline";
import { assertRegisteredFreeTeamOpen } from "@/server/teams/registered-team";
import { teamCabang, teamCabangJoinOn, teamRegistrationCloseSql } from "@/server/teams/team-cabang";
import { lockTeamRow, type LockedTeam } from "@/server/teams/team-row-lock";
import {
  announceCaptainOffersLapsed,
  lapseOpenCaptainOffersFor,
  lapseOpenCaptainOffersOfTeams,
} from "@/server/teams/team-captain-offer-service";
import { isRemovedFromCompetition } from "@/server/participants/participant-removal-service";
import {
  REMOVED_BY_HOST_REGISTRATION_MESSAGE,
  REMOVED_INVITEE_MESSAGE,
} from "@/server/participants/participant-removal-core";

// Postgres error code extraction. drizzle-orm wraps the underlying postgres error in a
// DrizzleQueryError whose `.cause` carries the pg error fields, so reading `.code` directly off
// the thrown object yields undefined. Read both shapes — direct (from non-Drizzle paths, e.g.
// service-test mocks) and wrapped (production).
const pgErrorCode = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null) return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === "string") return direct;
  const cause = (error as { cause?: { code?: unknown } }).cause;
  if (cause && typeof cause === "object" && typeof cause.code === "string") return cause.code;
  return undefined;
};

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | TransactionClient;

const TEAM_COLUMNS = {
  id: teams.id,
  competitionId: teams.competitionId,
  categoryId: teams.categoryId,
  name: teams.name,
  captainId: teams.captainId,
  status: teams.status,
  createdAt: teams.createdAt,
  updatedAt: teams.updatedAt,
} as const;

type CompetitionTeamSnapshot = {
  id: string;
  institutionId: string;
  channel: CompetitionChannel;
  title: string;
  status: "draft" | "published" | "archived";
  mode: "individual" | "team" | "both" | null;
  maxTeamSize: number | null;
  registrationEndAt: Date | null;
};

const loadCompetitionForTeams = async (
  competitionId: string,
  db: Database,
): Promise<CompetitionTeamSnapshot | null> => {
  const [row] = await db
    .select({
      id: competitions.id,
      institutionId: competitions.institutionId,
      channel: competitions.channel,
      title: competitions.title,
      status: competitions.status,
      mode: competitions.mode,
      maxTeamSize: competitions.maxTeamSize,
      registrationEndAt: competitions.registrationEndAt,
    })
    .from(competitions)
    .where(and(eq(competitions.id, competitionId), isNull(competitions.deletedAt)))
    .limit(1);

  return row ?? null;
};

type OpenEntryCabang = EntryCabang & { registrationEndAt: Date };

const throwTeamCategoryNotFound = (): never => {
  throw new TeamError("team_category_not_found", "Cabang tidak ditemukan di lomba ini.");
};

// Assert the competition exists and is published. Returns the snapshot for downstream guards.
const assertCompetitionPublishedForTeams = (
  competition: CompetitionTeamSnapshot | null,
): CompetitionTeamSnapshot => {
  if (!competition) {
    throw new TeamError("team_competition_not_found", "Competition not found");
  }
  if (competition.status !== "published") {
    throw new TeamError(
      "team_competition_not_published",
      "Competition is not open for team registration",
    );
  }
  return competition;
};

// Assert the cabang accepts team registration and its registration is still open. Returns the
// cabang with its close for downstream guards (size enforcement, invite expiry).
const assertCabangTakesTeams = (cabang: EntryCabang | null, now: Date): OpenEntryCabang => {
  if (!cabang) return throwTeamCategoryNotFound();
  if (cabang.cancelledAt) throw new TeamError("cabang_cancelled", "Cabang has been cancelled");
  if (cabang.mode !== "team" && cabang.mode !== "both") {
    throw new TeamError(
      "team_competition_mode_not_allowed",
      "This competition does not accept team registration",
    );
  }
  if (!cabang.registrationEndAt || cabang.registrationEndAt.getTime() <= now.getTime()) {
    throw new TeamError(
      "team_competition_registration_closed",
      "Registration window for this competition has closed",
    );
  }
  return { ...cabang, registrationEndAt: cabang.registrationEndAt };
};

// The cabang a request creates a team in: the one it names, or the only one the competition
// holds. A competition that holds none is refused as a cabang that is not found.
export const resolveTeamCategoryId = async (
  db: Database,
  competitionId: string,
  requestedCategoryId: unknown,
): Promise<string> => {
  const choice = await resolveRequestedCabang(db, competitionId, requestedCategoryId);
  if (choice.kind === "choice_required") {
    throw new TeamError("team_category_required", "Pilih cabang lomba yang ingin diikuti.");
  }
  if (choice.kind === "not_found") return throwTeamCategoryNotFound();
  if (choice.kind === "no_cabang") return throwTeamCategoryNotFound();
  return choice.categoryId;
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

// Find any active team membership the candidate currently holds for this competition, in any
// cabang. Used by the team page when the competition holds no cabang.
const findActiveTeamMembershipForCompetition = async (
  userId: string,
  competitionId: string,
  db: Database,
): Promise<{ teamId: string } | null> => {
  const [row] = await db
    .select({ teamId: teamMemberships.teamId })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .where(
      and(
        eq(teamMemberships.userId, userId),
        eq(teams.competitionId, competitionId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .limit(1);

  return row ?? null;
};

// Find the active team membership the candidate holds in one cabang of the competition. Used by
// create (captain auto-membership) and by the team page of a cabang.
const findActiveTeamMembershipForCabang = async (
  userId: string,
  competitionId: string,
  categoryId: string,
  db: Database,
): Promise<{ teamId: string } | null> => {
  const [row] = await db
    .select({ teamId: teamMemberships.teamId })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .where(
      and(
        eq(teamMemberships.userId, userId),
        eq(teams.competitionId, competitionId),
        eq(teams.categoryId, categoryId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .limit(1);

  return row ?? null;
};

const assertNotCompetitionHost = async (
  tx: DbOrTx,
  userId: string,
  competitionId: string,
): Promise<void> => {
  if (await isCompetitionHost(userId, competitionId, tx)) {
    throw new TeamError(
      "team_host_of_competition",
      "The owner and staff of the competition's institution cannot join it",
    );
  }
};

const assertNotRemovedByHost = async (
  tx: DbOrTx,
  userId: string,
  competitionId: string,
): Promise<void> => {
  if (await isRemovedFromCompetition(tx, userId, competitionId)) {
    throw new TeamError("registration_removed_by_host", REMOVED_BY_HOST_REGISTRATION_MESSAGE);
  }
};

// A person with no account yet cannot have been removed, so there is nothing to look up.
const assertInviteeNotRemovedByHost = async (
  tx: DbOrTx,
  recipient: { targetUserId: string | null },
  competitionId: string,
): Promise<void> => {
  if (recipient.targetUserId === null) return;
  if (await isRemovedFromCompetition(tx, recipient.targetUserId, competitionId)) {
    throw new TeamError("team_invitee_removed_by_host", REMOVED_INVITEE_MESSAGE);
  }
};

const loadTeamById = async (teamId: string, db: Database): Promise<TeamRecord | null> => {
  const [row] = await db.select(TEAM_COLUMNS).from(teams).where(eq(teams.id, teamId)).limit(1);
  return row ?? null;
};

const loadActiveRoster = async (teamId: string, db: Database): Promise<TeamRosterEntry[]> => {
  return db
    .select({
      membershipId: teamMemberships.id,
      userId: teamMemberships.userId,
      role: teamMemberships.role,
      status: teamMemberships.status,
      joinedAt: teamMemberships.joinedAt,
      displayName: userProfiles.displayName,
      email: users.email,
    })
    .from(teamMemberships)
    .innerJoin(users, eq(users.id, teamMemberships.userId))
    .leftJoin(userProfiles, eq(userProfiles.userId, teamMemberships.userId))
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.status, "active")))
    .orderBy(teamMemberships.joinedAt);
};

const loadPendingInvitations = async (
  teamId: string,
  db: Database,
): Promise<
  {
    id: string;
    tokenHash: string;
    invitedEmail: string;
    status: "pending" | "pending_claim";
    expiresAt: Date;
    createdAt: Date;
  }[]
> => {
  const rows = await db
    .select({
      id: teamInvitations.id,
      tokenHash: teamInvitations.tokenHash,
      invitedEmail: teamInvitations.invitedEmail,
      status: teamInvitations.status,
      expiresAt: teamInvitations.expiresAt,
      createdAt: teamInvitations.createdAt,
    })
    .from(teamInvitations)
    // Both live states — a pending_claim seat is shown to the captain (and counts toward capacity).
    .where(
      and(
        eq(teamInvitations.teamId, teamId),
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
      ),
    )
    .orderBy(teamInvitations.createdAt);

  return rows.map((row) => ({
    ...row,
    status: row.status as "pending" | "pending_claim",
  }));
};

// Create a team for the calling candidate. Inserts the team row and the captain's
// team_memberships row in a single transaction. The captain is the first roster seat and
// counts toward maxTeamSize.
export const createTeam = async (
  userId: string,
  competitionId: string,
  payload: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<TeamRecord> => {
  const { name, categoryId: requestedCategoryId } = parseTeamCreateInput(payload);

  const loadedCompetition = await loadCompetitionForTeams(competitionId, db);
  if (loadedCompetition) {
    assertCompetitionIsHosted(loadedCompetition, (code, message) => new TeamError(code, message));
  }
  const competition = assertCompetitionPublishedForTeams(loadedCompetition);
  const categoryId = await resolveTeamCategoryId(db, competitionId, requestedCategoryId);
  assertCabangTakesTeams(await loadEntryCabang(db, competitionId, categoryId), now);

  const existing = await findActiveTeamMembershipForCabang(userId, competitionId, categoryId, db);
  if (existing) {
    throw new TeamError(
      "team_candidate_already_member",
      "You are already on a team for this competition",
    );
  }

  try {
    return await db.transaction(async (tx) => {
      // Rule 25: read again under the lock an unpublish takes, so a team cannot land on a
      // competition unpublished a moment before.
      await acquireCompetitionParticipationLock(tx, competitionId);
      await assertCompetitionTakesNewParticipantsUnderLock(
        tx,
        competitionId,
        (code, message) => new TeamError(code, message),
      );
      const lockedCompetition = await loadCompetitionForTeams(
        competitionId,
        tx as unknown as Database,
      );
      if (lockedCompetition) {
        assertCompetitionIsHosted(
          lockedCompetition,
          (code, message) => new TeamError(code, message),
        );
      }
      const lockedOpenCompetition = assertCompetitionPublishedForTeams(lockedCompetition);
      assertCabangTakesTeams(await loadEntryCabang(tx, competitionId, categoryId), now);
      await assertInstitutionTakesNewTeamRegistrations(lockedOpenCompetition.institutionId, tx);
      await assertNotCompetitionHost(tx, userId, competition.id);
      await assertNotRemovedByHost(tx, userId, competition.id);

      const [team] = await tx
        .insert(teams)
        .values({
          competitionId: competition.id,
          categoryId,
          name,
          captainId: userId,
          status: "forming",
        })
        .returning(TEAM_COLUMNS);

      if (!team) {
        throw new TeamError("team_invalid_payload", "Failed to create team");
      }

      await tx.insert(teamMemberships).values({
        teamId: team.id,
        userId,
        role: "captain",
        status: "active",
        joinedAt: now,
        legalVersion: LEGAL_DOCUMENT.version,
      });

      return team;
    });
  } catch (error) {
    if (error instanceof TeamError) throw error;
    if (pgErrorCode(error) === "23505") {
      // Unique-violation can come from teams_category_name_unique_idx or the team
      // membership partial unique. Both are name/duplicate problems for the user.
      throw new TeamError(
        "team_name_taken",
        "A team with this name already exists for this competition",
      );
    }
    throw error;
  }
};

const assertTeamForming = (team: { status: TeamRecord["status"] }): void => {
  if (team.status !== "forming") {
    throw new TeamError("team_not_forming", "Team is no longer in forming state", {
      currentStatus: team.status,
    });
  }
};

const assertCaptain = (team: { captainId: string }, userId: string): void => {
  if (team.captainId !== userId) {
    throw new TeamError("team_not_captain", "Only the team captain may perform this action");
  }
};

// A captain-only write re-reads who the captain is under the team row lock: the check before the
// transaction is only a fast refusal, and a hand-over can commit between it and the write.
const lockTeamAsCaptain = async (
  tx: TransactionClient,
  teamId: string,
  userId: string,
): Promise<LockedTeam> => {
  const team = await lockTeamRow(tx, teamId);
  if (!team) throw new TeamError("team_not_found", "Team not found");
  assertCaptain(team, userId);
  return team;
};

// Captain renames the team. Forming-only.
export const updateTeam = async (
  userId: string,
  teamId: string,
  payload: unknown,
  db: Database = getDb(),
): Promise<TeamRecord> => {
  const { name } = parseTeamUpdateInput(payload);
  const team = await loadTeamById(teamId, db);
  if (!team) throw new TeamError("team_not_found", "Team not found");

  assertCaptain(team, userId);
  assertTeamForming(team);

  try {
    return await db.transaction(async (tx) => {
      await lockTeamAsCaptain(tx, teamId, userId);

      // TOCTOU guard: include status='forming' so a concurrent disband between the read above and
      // this UPDATE does not silently mutate a cancelled team. Zero rowsAffected → team_not_forming.
      const [updated] = await tx
        .update(teams)
        .set({ name, updatedAt: sql`now()` })
        .where(and(eq(teams.id, teamId), eq(teams.status, "forming")))
        .returning(TEAM_COLUMNS);

      if (!updated) {
        throw new TeamError("team_not_forming", "Team is no longer in forming state");
      }
      return updated;
    });
  } catch (error) {
    if (error instanceof TeamError) throw error;
    if (pgErrorCode(error) === "23505") {
      throw new TeamError(
        "team_name_taken",
        "A team with this name already exists for this competition",
      );
    }
    throw error;
  }
};

// A disbanded team keeps its row as a record: its open invitations are cancelled, its open captain
// offers lapse, its active memberships removed and its status set to cancelled.
const disbandTeams = async (tx: TransactionClient, teamIds: string[], now: Date): Promise<void> => {
  await lapseOpenCaptainOffersOfTeams(tx, teamIds, now);

  await tx
    .update(teamInvitations)
    .set({ status: "cancelled" })
    .where(
      and(
        inArray(teamInvitations.teamId, teamIds),
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
      ),
    );

  await tx
    .update(teamMemberships)
    .set({ status: "removed" })
    .where(and(inArray(teamMemberships.teamId, teamIds), eq(teamMemberships.status, "active")));

  await tx
    .update(teams)
    .set({ status: "cancelled", updatedAt: now })
    .where(inArray(teams.id, teamIds));
};

const disbandEveryOpenTeamWhere = async (
  tx: TransactionClient,
  scope: SQL,
  now: Date,
): Promise<string[]> => {
  const openTeams = await tx
    .select({ id: teams.id })
    .from(teams)
    .where(and(scope, ne(teams.status, "cancelled")));
  if (openTeams.length === 0) return [];

  const teamIds = openTeams.map((team) => team.id);
  await disbandTeams(tx, teamIds, now);
  return teamIds;
};

// Disbands every team of the competition that is not already cancelled, and returns their ids.
// Called inside the transaction of a cancellation of the competition, after its registrations are cancelled.
export const disbandEveryTeamOfCompetition = (
  competitionId: string,
  now: Date,
  tx: TransactionClient,
): Promise<string[]> => disbandEveryOpenTeamWhere(tx, eq(teams.competitionId, competitionId), now);

// Disbands every team of the cabang that is not already cancelled, and returns their ids. Called
// inside the transaction of a cabang cancel, after its registrations are cancelled.
export const disbandEveryTeamOfCabang = (
  competitionId: string,
  categoryId: string,
  now: Date,
  tx: TransactionClient,
): Promise<string[]> =>
  disbandEveryOpenTeamWhere(
    tx,
    and(eq(teams.competitionId, competitionId), eq(teams.categoryId, categoryId))!,
    now,
  );

// Captain disbands the team. Atomically: cancels every pending invitation, marks every active
// membership row as removed, and flips the team status to cancelled. The team row remains as a
// historical artefact (FK targets stay valid for any future audit).
export const disbandTeam = async (
  userId: string,
  teamId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  const team = await loadTeamById(teamId, db);
  if (!team) throw new TeamError("team_not_found", "Team not found");

  assertCaptain(team, userId);
  assertTeamForming(team);

  await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, team.competitionId);
    const lockedTeam = await lockTeamAsCaptain(tx, teamId, userId);
    assertTeamForming(lockedTeam);
    await disbandTeams(tx, [teamId], now);
  });

  logger.info("team.disbanded", { teamId });
};

// Get the full team + roster + pending invites snapshot. Read-side: any active member or the
// captain may call. Anyone else gets 403.
export const getTeamForViewer = async (
  userId: string,
  teamId: string,
  db: Database = getDb(),
): Promise<TeamWithRoster> => {
  const team = await loadTeamById(teamId, db);
  if (!team) throw new TeamError("team_not_found", "Team not found");

  const [membership] = await db
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.userId, userId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership && team.captainId !== userId) {
    throw new TeamError("team_forbidden", "You do not have access to this team");
  }

  const [roster, pendingInvitations] = await Promise.all([
    loadActiveRoster(teamId, db),
    loadPendingInvitations(teamId, db),
  ]);

  return { team, roster, pendingInvitations };
};

// Resolve the team that the calling candidate currently belongs to (active membership) for a
// given competition. Returns the snapshot or null if the candidate is not on any team. Used by
// the team page to bootstrap state.
// Called with a categoryId, it reads only the team in that cabang.
export const getTeamForCompetitionAndCandidate = async (
  userId: string,
  competitionId: string,
  db: Database = getDb(),
  categoryId?: string,
): Promise<TeamWithRoster | null> => {
  const membership =
    categoryId === undefined
      ? await findActiveTeamMembershipForCompetition(userId, competitionId, db)
      : await findActiveTeamMembershipForCabang(userId, competitionId, categoryId, db);
  if (!membership) return null;
  return getTeamForViewer(userId, membership.teamId, db);
};

type TeamInviteRecipient = {
  invitedEmail: string;
  targetUserId: string | null;
  status: "pending" | "pending_claim";
};

const resolveTeamInviteRecipient = async (
  invitedIdentifier: string,
  db: Database,
): Promise<TeamInviteRecipient> => {
  // Classify (username/email) and resolve via the shared resolver.
  const classified = classifyInviteIdentifier(invitedIdentifier);
  if (!classified) {
    throw new TeamError(
      "team_invalid_identifier",
      "invitedIdentifier must be a valid username or email address",
    );
  }

  const resolution = await resolveInviteRecipient(classified, db);
  if (resolution.mode === "username_not_found") {
    throw new TeamError("team_invite_recipient_not_found", "No account exists for that username");
  }

  const invitedEmail = resolution.invitedEmail;
  const targetUserId = resolution.mode === "targeted" ? resolution.targetUserId : null;
  const status = resolution.mode === "targeted" ? "pending" : "pending_claim";

  return { invitedEmail, targetUserId, status };
};

const assertTeamHasRoomForInvite = async (
  tx: DbOrTx,
  teamId: string,
  maxTeamSize: number | null,
): Promise<void> => {
  // Capacity counts an in-flight invite seat in EITHER live state (pending or pending_claim).
  if (maxTeamSize !== null) {
    const [activeCountRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(teamMemberships)
      .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.status, "active")));
    const [pendingCountRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(teamInvitations)
      .where(
        and(
          eq(teamInvitations.teamId, teamId),
          inArray(teamInvitations.status, ["pending", "pending_claim"]),
        ),
      );

    const used = (activeCountRow?.count ?? 0) + (pendingCountRow?.count ?? 0);
    if (used >= maxTeamSize) {
      throw new TeamError(
        "team_at_capacity",
        `Team has reached the maximum size of ${maxTeamSize}`,
      );
    }
  }
};

const assertInviteeNotOnTeamOrInvited = async (
  tx: DbOrTx,
  teamId: string,
  invitedEmail: string,
): Promise<void> => {
  const [existingActiveMember] = await tx
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .innerJoin(users, eq(users.id, teamMemberships.userId))
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(users.email, invitedEmail),
        eq(teamMemberships.status, "active"),
      ),
    )
    .limit(1);

  if (existingActiveMember) {
    throw new TeamError(
      "team_candidate_already_member",
      "This person is already on the team roster",
    );
  }

  const [existingPending] = await tx
    .select({ id: teamInvitations.id })
    .from(teamInvitations)
    .where(
      and(
        eq(teamInvitations.teamId, teamId),
        eq(teamInvitations.invitedEmail, invitedEmail),
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
      ),
    )
    .limit(1);

  if (existingPending) {
    throw new TeamError(
      "team_invite_already_pending",
      "An active invitation for this email already exists for this team",
    );
  }
};

const insertTeamInvitation = async (
  tx: DbOrTx,
  input: {
    teamId: string;
    invitedByUserId: string;
    recipient: TeamInviteRecipient;
    expiresAt: Date;
  },
): Promise<{
  invitation: { id: string; invitedEmail: string; expiresAt: Date };
  rawToken: string;
}> => {
  const rawToken = generateRawToken();
  const tokenHash = hashToken(rawToken);

  const [invitation] = await tx
    .insert(teamInvitations)
    .values({
      teamId: input.teamId,
      invitedEmail: input.recipient.invitedEmail,
      invitedByUserId: input.invitedByUserId,
      tokenHash,
      status: input.recipient.status,
      targetUserId: input.recipient.targetUserId,
      expiresAt: input.expiresAt,
    })
    .returning({
      id: teamInvitations.id,
      invitedEmail: teamInvitations.invitedEmail,
      expiresAt: teamInvitations.expiresAt,
    });

  if (!invitation) {
    throw new TeamError("team_invalid_payload", "Failed to create team invitation");
  }

  return { invitation, rawToken };
};

// Dual-channel send: in-app inbox entry is already live (target_user_id) for targeted invites;
// the email is the second channel via a queued BullMQ job. Fire-and-forget — an enqueue failure
// never blocks invite creation.
const dispatchTeamInvitation = async (
  teamId: string,
  invitationId: string,
  rawToken: string,
): Promise<void> => {
  try {
    await enqueueTeamInvitationDispatch({ invitationId, rawToken });
  } catch (enqueueError) {
    logger.warn("team_invitation.dispatch.enqueue_failed", {
      teamId,
      invitationId,
      error: enqueueError instanceof Error ? enqueueError.message : String(enqueueError),
    });
  }
};

const assertTeamStillForming = async (tx: DbOrTx, teamId: string): Promise<void> => {
  const [row] = await tx
    .select({ status: teams.status })
    .from(teams)
    .where(eq(teams.id, teamId))
    .limit(1);

  if (!row) {
    throw new TeamError("team_not_found", "Team not found");
  }
  if (row.status !== "forming") {
    throw new TeamError(
      "team_state_conflict",
      "Team state changed while the invitation was being sent. Reload and retry.",
    );
  }
};

// A registered free team keeps taking invites until registration closes, and each one expires
// at the close.
const inviteToRegisteredTeam = async (
  userId: string,
  team: TeamRecord,
  invitedIdentifier: string,
  db: Database,
  now: Date,
): Promise<{ id: string; invitedEmail: string; expiresAt: Date }> => {
  await assertRegisteredFreeTeamOpen(db, team.id, now);

  const recipient = await resolveTeamInviteRecipient(invitedIdentifier, db);

  const { invitation, rawToken } = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, team.competitionId);
    await assertCompetitionTakesNewParticipantsUnderLock(
      tx,
      team.competitionId,
      (code, message) => new TeamError(code, message),
    );
    await lockTeamAsCaptain(tx, team.id, userId);
    const limits = await assertRegisteredFreeTeamOpen(tx, team.id, now);
    await assertTeamHasRoomForInvite(tx, team.id, limits.maxTeamSize);
    await assertInviteeNotOnTeamOrInvited(tx, team.id, recipient.invitedEmail);
    await assertInviteeNotRemovedByHost(tx, recipient, team.competitionId);
    return insertTeamInvitation(tx, {
      teamId: team.id,
      invitedByUserId: userId,
      recipient,
      expiresAt: limits.closesAt,
    });
  });

  await dispatchTeamInvitation(team.id, invitation.id, rawToken);

  return invitation;
};

// Captain invites a candidate by email. Enforces:
//   - team is forming
//   - or the team is a registered free team and registration is still open
//   - competition is still playable for teams (window open)
//   - capacity: (active roster + pending invitations) < maxTeamSize
//   - no existing pending invitation to this email for this team
//   - no existing active membership for an account holding this email on this team
export const inviteTeamMember = async (
  userId: string,
  teamId: string,
  payload: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<{ id: string; invitedEmail: string; expiresAt: Date }> => {
  const { invitedIdentifier } = parseTeamInviteCreateInput(payload);

  const team = await loadTeamById(teamId, db);
  if (!team) throw new TeamError("team_not_found", "Team not found");
  assertCaptain(team, userId);
  if (team.status === "submitted") {
    return inviteToRegisteredTeam(userId, team, invitedIdentifier, db, now);
  }
  assertTeamForming(team);

  assertCompetitionPublishedForTeams(await loadCompetitionForTeams(team.competitionId, db));
  assertCabangTakesTeams(await loadEntryCabang(db, team.competitionId, team.categoryId), now);

  const recipient = await resolveTeamInviteRecipient(invitedIdentifier, db);

  // Rule 25: the seat count and the insert run under the participation lock that registering the
  // team also takes, so an invite cannot land on a team that registered a moment before.
  const { invitation, rawToken } = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, team.competitionId);
    await assertCompetitionTakesNewParticipantsUnderLock(
      tx,
      team.competitionId,
      (code, message) => new TeamError(code, message),
    );
    await lockTeamAsCaptain(tx, team.id, userId);
    await assertTeamStillForming(tx, team.id);
    // Read again under the lock that moving the close also takes, so the invite expires at the close
    // as it stands when the invite is written.
    const lockedCompetition = await loadCompetitionForTeams(
      team.competitionId,
      tx as unknown as Database,
    );
    assertCompetitionPublishedForTeams(lockedCompetition);
    const cabang = assertCabangTakesTeams(
      await loadEntryCabang(tx, team.competitionId, team.categoryId),
      now,
    );
    await assertTeamHasRoomForInvite(tx, team.id, cabang.maxTeamSize);
    await assertInviteeNotOnTeamOrInvited(tx, team.id, recipient.invitedEmail);
    await assertInviteeNotRemovedByHost(tx, recipient, team.competitionId);
    return insertTeamInvitation(tx, {
      teamId: team.id,
      invitedByUserId: userId,
      recipient,
      expiresAt: cabang.registrationEndAt,
    });
  });

  await dispatchTeamInvitation(team.id, invitation.id, rawToken);

  return invitation;
};

// Captain cancels a pending invitation.
export const cancelTeamInvitation = async (
  userId: string,
  teamId: string,
  invitationId: string,
  db: Database = getDb(),
): Promise<void> => {
  const team = await loadTeamById(teamId, db);
  if (!team) throw new TeamError("team_not_found", "Team not found");
  assertCaptain(team, userId);
  assertTeamForming(team);

  const [invitation] = await db
    .select({ id: teamInvitations.id, status: teamInvitations.status })
    .from(teamInvitations)
    .where(and(eq(teamInvitations.id, invitationId), eq(teamInvitations.teamId, teamId)))
    .limit(1);

  if (!invitation) {
    throw new TeamError("team_invite_not_found", "Team invitation not found");
  }
  // A pending OR pending_claim invite can be cancelled by the captain (the dedup + capacity guards
  // span both states, so cancel must too).
  if (invitation.status !== "pending" && invitation.status !== "pending_claim") {
    throw new TeamError(
      "team_invite_not_actionable",
      `Invitation is ${invitation.status} and cannot be cancelled`,
    );
  }

  await db.transaction(async (tx) => {
    await lockTeamAsCaptain(tx, teamId, userId);
    await tx
      .update(teamInvitations)
      .set({ status: "cancelled" })
      .where(eq(teamInvitations.id, invitationId));
  });
};

// An accept of the same invite may land first, so the cancel lands only on an invite still open.
const cancelInvitationIfStillOpen = async (db: DbOrTx, invitationId: string): Promise<void> => {
  const cancelled = await db
    .update(teamInvitations)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(teamInvitations.id, invitationId),
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
      ),
    )
    .returning({ id: teamInvitations.id });

  if (cancelled.length === 0) {
    throw new TeamError(
      "team_invite_not_actionable",
      "Invitation is no longer open and cannot be cancelled",
    );
  }
};

// Captain cancels a pending or pending_claim invitation by its tokenHash (the value stored in the
// DB), on a forming team, or on a registered free team until registration closes.
export const cancelTeamInvitationByToken = async (
  userId: string,
  teamId: string,
  tokenHash: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  const team = await loadTeamById(teamId, db);
  if (!team) throw new TeamError("team_not_found", "Team not found");
  assertCaptain(team, userId);
  const cancelsOnRegisteredTeam = team.status === "submitted";
  if (cancelsOnRegisteredTeam) {
    await assertRegisteredFreeTeamOpen(db, team.id, now);
  } else {
    assertTeamForming(team);
  }

  const [invitation] = await db
    .select({ id: teamInvitations.id, status: teamInvitations.status })
    .from(teamInvitations)
    .where(and(eq(teamInvitations.tokenHash, tokenHash), eq(teamInvitations.teamId, teamId)))
    .limit(1);

  if (!invitation) {
    throw new TeamError("team_invite_not_found", "Team invitation not found");
  }
  // A pending OR pending_claim invite can be cancelled by the captain (the dedup + capacity guards
  // span both states, so cancel must too).
  if (invitation.status !== "pending" && invitation.status !== "pending_claim") {
    throw new TeamError(
      "team_invite_not_actionable",
      `Invitation is ${invitation.status} and cannot be cancelled`,
    );
  }

  await db.transaction(async (tx) => {
    await lockTeamAsCaptain(tx, teamId, userId);
    await cancelInvitationIfStillOpen(tx, invitation.id);
  });
};

type InvitationForAccept = {
  id: string;
  teamId: string;
  status: TeamInvitationStatus;
  targetUserId: string | null;
  expiresAt: Date;
  competitionId: string;
  institutionId: string;
  registrationEndAt: Date | null;
};

const loadInvitationForAccept = async (
  tx: DbOrTx,
  invitationId: string,
): Promise<InvitationForAccept | null> => {
  const [row] = await tx
    .select({
      id: teamInvitations.id,
      teamId: teamInvitations.teamId,
      status: teamInvitations.status,
      targetUserId: teamInvitations.targetUserId,
      expiresAt: teamInvitations.expiresAt,
      competitionId: teams.competitionId,
      institutionId: competitions.institutionId,
      registrationEndAt: teamRegistrationCloseSql(),
    })
    .from(teamInvitations)
    .innerJoin(teams, eq(teams.id, teamInvitations.teamId))
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .leftJoin(teamCabang, teamCabangJoinOn())
    .where(eq(teamInvitations.id, invitationId))
    .limit(1);

  return row ?? null;
};

// Every invite expires when registration closes, so an invite that expired with the close says so.
const expiredInvitationError = (invitation: InvitationForAccept, now: Date): TeamError => {
  const expiredWithTheRegistrationClose = isRegistrationEndPast(
    invitation.registrationEndAt,
    now.getTime(),
  );

  if (expiredWithTheRegistrationClose) {
    return new TeamError(
      "team_competition_registration_closed",
      "Registration window for this competition has closed",
    );
  }
  return new TeamError("team_invite_not_actionable", "Invitation has expired");
};

const assertAccountCanJoinTeam = async (
  tx: DbOrTx,
  userId: string,
  competitionId: string,
  categoryId: string,
): Promise<void> => {
  // Candidate-verification gate (team membership is candidate-scoped). The accepting account IS
  // the resolved target; it must hold candidate verification. Non-leaking 403.
  const [sessionUser] = await tx
    .select({ id: users.id, candidateVerifiedAt: users.candidateVerifiedAt })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!sessionUser || sessionUser.candidateVerifiedAt === null) {
    throw new TeamError(
      "team_invite_candidate_required",
      "Accepting this invitation requires a candidate-verified account",
    );
  }

  const [existingForCompetition] = await tx
    .select({ teamId: teamMemberships.teamId })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .where(
      and(
        eq(teamMemberships.userId, userId),
        eq(teams.competitionId, competitionId),
        eq(teams.categoryId, categoryId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .limit(1);

  if (existingForCompetition) {
    throw new TeamError(
      "team_candidate_already_member",
      "You are already on a team for this competition",
    );
  }

  await assertNotCompetitionHost(tx, userId, competitionId);
  await assertNotRemovedByHost(tx, userId, competitionId);
};

const insertActiveMembership = async (
  tx: DbOrTx,
  teamId: string,
  userId: string,
  now: Date,
): Promise<void> => {
  try {
    await tx.insert(teamMemberships).values({
      teamId,
      userId,
      role: "member",
      status: "active",
      joinedAt: now,
      legalVersion: LEGAL_DOCUMENT.version,
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      throw new TeamError("team_candidate_already_member", "You are already on this team");
    }
    throw error;
  }
};

type AcceptedInvitation = {
  teamId: string;
  competitionId: string;
  registrationId: string | null;
  // Set when the join created a registration row, so the documents it was asked for are announced.
  askedDocuments: AskRequiredDocumentsResult | null;
};

// The invite's status was read before the lock, so an invite cancelled since then refuses the accept.
const markInvitationAcceptedIfPending = async (
  tx: DbOrTx,
  invitationId: string,
  now: Date,
): Promise<void> => {
  const accepted = await tx
    .update(teamInvitations)
    .set({ status: "accepted", acceptedAt: now })
    .where(and(eq(teamInvitations.id, invitationId), eq(teamInvitations.status, "pending")))
    .returning({ id: teamInvitations.id });

  if (accepted.length === 0) {
    throw new TeamError(
      "team_invite_not_actionable",
      "Invitation is no longer pending and cannot be accepted",
    );
  }
};

const joinFormingTeam = async (
  tx: DbOrTx,
  invitationId: string,
  team: { id: string; competitionId: string; categoryId: string },
  userId: string,
  now: Date,
): Promise<AcceptedInvitation> => {
  // Read under the participation lock that moving the close also takes, so an accept after the
  // close is refused whatever expiry the invite carries.
  const lockedCabang = await loadEntryCabang(tx, team.competitionId, team.categoryId);
  if (lockedCabang?.cancelledAt)
    throw new TeamError("cabang_cancelled", "Cabang has been cancelled");
  if (isRegistrationEndPast(lockedCabang?.registrationEndAt, now.getTime())) {
    throw new TeamError(
      "team_competition_registration_closed",
      "Registration window for this competition has closed",
    );
  }
  await assertAccountCanJoinTeam(tx, userId, team.competitionId, team.categoryId);
  await insertActiveMembership(tx, team.id, userId, now);
  await markInvitationAcceptedIfPending(tx, invitationId, now);

  logger.info("team_invitation.accepted", { teamId: team.id });

  return {
    teamId: team.id,
    competitionId: team.competitionId,
    registrationId: null,
    askedDocuments: null,
  };
};

// Counted under the participation lock, so two accepts at once cannot both take the last seat.
const assertRegisteredTeamHasSeat = async (
  tx: DbOrTx,
  teamId: string,
  maxTeamSize: number | null,
): Promise<void> => {
  if (maxTeamSize === null) return;

  const [activeCountRow] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(teamMemberships)
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.status, "active")));

  if ((activeCountRow?.count ?? 0) >= maxTeamSize) {
    throw new TeamError("team_at_capacity", `Team has reached the maximum size of ${maxTeamSize}`);
  }
};

type TeamReview = {
  internalReviewStatus: CompetitionRegistrationReviewStatus;
  internalNotes: string | null;
};

// The organiser reviews a team as one, so a teammate who joins later takes the team's review.
const loadTeamReview = async (tx: DbOrTx, teamId: string): Promise<TeamReview> => {
  const [row] = await tx
    .select({
      internalReviewStatus: competitionRegistrations.internalReviewStatus,
      internalNotes: competitionRegistrations.internalNotes,
    })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        eq(competitionRegistrations.status, "confirmed"),
      ),
    )
    .orderBy(competitionRegistrations.registeredAt, competitionRegistrations.id)
    .limit(1);

  if (!row) {
    throw new TeamError(
      "team_state_conflict",
      "Team state changed during acceptance. Reload and retry.",
    );
  }

  return row;
};

const insertTeamMemberRegistration = async (
  tx: DbOrTx,
  team: { id: string; competitionId: string; categoryId: string },
  userId: string,
  review: TeamReview,
  now: Date,
): Promise<string> => {
  try {
    const [registration] = await tx
      .insert(competitionRegistrations)
      .values({
        competitionId: team.competitionId,
        categoryId: team.categoryId,
        studentId: userId,
        teamId: team.id,
        registrationType: "team",
        status: "confirmed",
        internalReviewStatus: review.internalReviewStatus,
        internalNotes: review.internalNotes,
        registeredAt: now,
        legalVersion: LEGAL_DOCUMENT.version,
      })
      .returning({ id: competitionRegistrations.id });
    return registration!.id;
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      throw new TeamError(
        "team_member_already_registered",
        "You are already registered for this competition",
      );
    }
    throw error;
  }
};

// Compare-and-set on the team's status: a team that left submitted refuses the join.
const touchSubmittedTeam = async (tx: DbOrTx, teamId: string, now: Date): Promise<void> => {
  const touched = await tx
    .update(teams)
    .set({ updatedAt: now })
    .where(and(eq(teams.id, teamId), eq(teams.status, "submitted")))
    .returning({ id: teams.id });

  if (touched.length === 0) {
    throw new TeamError(
      "team_state_conflict",
      "Team state changed during acceptance. Reload and retry.",
    );
  }
};

const joinRegisteredTeam = async (
  tx: DbOrTx,
  invitationId: string,
  team: { id: string; competitionId: string; categoryId: string },
  userId: string,
  now: Date,
): Promise<AcceptedInvitation> => {
  const limits = await assertRegisteredFreeTeamOpen(tx, team.id, now);
  await assertAccountCanJoinTeam(tx, userId, team.competitionId, team.categoryId);
  await assertRegisteredTeamHasSeat(tx, team.id, limits.maxTeamSize);
  await insertActiveMembership(tx, team.id, userId, now);
  const teamReview = await loadTeamReview(tx, team.id);
  const registrationId = await insertTeamMemberRegistration(tx, team, userId, teamReview, now);
  await markInvitationAcceptedIfPending(tx, invitationId, now);
  await touchSubmittedTeam(tx, team.id, now);

  const askedDocuments = await askRequiredDocumentsForRegistrations(
    tx,
    team.competitionId,
    [{ id: registrationId, studentId: userId, teamId: team.id }],
    now,
  );

  logger.info("team_invitation.accepted_into_registered_team", { teamId: team.id });

  return { teamId: team.id, competitionId: team.competitionId, registrationId, askedDocuments };
};

// In-app, session-id-matched acceptance. The invitation is addressed by id (from the
// recipient's inbox) and accepted ONLY when session.user.id === target_user_id. A `pending_claim`
// invite has a null target and is therefore unacceptable until claim-at-signup attaches it. A
// non-leaking 404 collapses "does not exist" and "addressed to a different user". Team membership is
// candidate-scoped, so the candidate-verification gate fires here at the accept mutation.
// A registered free team takes the teammate with their own confirmed registration until
// registration closes.
export const acceptTeamInvitationForUser = async (
  invitationId: string,
  sessionUserId: string,
  db: Database = getDb(),
  now?: Date,
): Promise<{ teamId: string }> => {
  const accepted = await db.transaction(async (tx) => {
    const invitation = await loadInvitationForAccept(tx, invitationId);

    if (!invitation || invitation.targetUserId !== sessionUserId) {
      throw new TeamError("team_invite_not_found", "Team invitation not found");
    }

    if (invitation.status !== "pending") {
      throw new TeamError(
        "team_invite_not_actionable",
        `Invitation is ${invitation.status} and cannot be accepted`,
      );
    }

    const checkedAt = now ?? new Date();
    if (invitation.expiresAt < checkedAt) {
      await tx
        .update(teamInvitations)
        .set({ status: "cancelled" })
        .where(eq(teamInvitations.id, invitation.id));
      throw expiredInvitationError(invitation, checkedAt);
    }

    // Rule 25: taken before the team is read, so a team registering at this moment is seen either
    // before or after, never half way.
    await acquireCompetitionParticipationLock(tx, invitation.competitionId);
    await assertCompetitionTakesNewParticipantsUnderLock(
      tx,
      invitation.competitionId,
      (code, message) => new TeamError(code, message),
    );
    // Read after the lock, so a wait on it cannot carry a moment before the close past it.
    const mutationAt = now ?? new Date();
    await assertInstitutionTakesNewTeamRegistrations(invitation.institutionId, tx);

    const [team] = await tx
      .select({
        id: teams.id,
        competitionId: teams.competitionId,
        categoryId: teams.categoryId,
        status: teams.status,
      })
      .from(teams)
      .where(eq(teams.id, invitation.teamId))
      .limit(1);

    if (!team) {
      throw new TeamError("team_not_found", "Team no longer exists");
    }

    if (team.status === "submitted") {
      return joinRegisteredTeam(tx, invitation.id, team, sessionUserId, mutationAt);
    }

    if (team.status !== "forming") {
      throw new TeamError("team_not_forming", "Team is no longer accepting members");
    }

    return joinFormingTeam(tx, invitation.id, team, sessionUserId, mutationAt);
  });

  const { registrationId } = accepted;
  if (accepted.askedDocuments !== null) {
    await notifyRegistrantsOfRequiredDocuments(accepted.competitionId, accepted.askedDocuments, db);
  }
  if (registrationId !== null) {
    enqueueRegistrationConfirmed({
      registrationId,
      studentId: sessionUserId,
      competitionId: accepted.competitionId,
      registrationType: "team",
    }).catch((err: unknown) => {
      logger.warn("registration.confirmed.enqueue_failed", {
        registrationId,
        error: err instanceof Error ? err.message : String(err),
      });
    });
    await recordOrganizerActivityQuietly(db, { registrationId, activityKind: "registration" });
  }

  return { teamId: accepted.teamId };
};

// An accept of the same invite may land first, so the decline lands only on an invite that is
// still pending.
const markInvitationDeclinedIfPending = async (db: DbOrTx, invitationId: string): Promise<void> => {
  const declined = await db
    .update(teamInvitations)
    .set({ status: "declined" })
    .where(and(eq(teamInvitations.id, invitationId), eq(teamInvitations.status, "pending")))
    .returning({ id: teamInvitations.id });

  if (declined.length === 0) {
    throw new TeamError(
      "team_invite_not_actionable",
      "Invitation is no longer pending and cannot be declined",
    );
  }
};

// In-app decline, session-id matched. Same ownership/non-leak model as accept. Only a
// live `pending` invite addressed to the caller can be declined.
export const declineTeamInvitationForUser = async (
  invitationId: string,
  sessionUserId: string,
  db: Database = getDb(),
): Promise<void> => {
  const [invitation] = await db
    .select({
      id: teamInvitations.id,
      status: teamInvitations.status,
      targetUserId: teamInvitations.targetUserId,
    })
    .from(teamInvitations)
    .where(eq(teamInvitations.id, invitationId))
    .limit(1);

  if (!invitation || invitation.targetUserId !== sessionUserId) {
    throw new TeamError("team_invite_not_found", "Team invitation not found");
  }

  if (invitation.status !== "pending") {
    throw new TeamError(
      "team_invite_not_actionable",
      `Invitation is ${invitation.status} and cannot be declined`,
    );
  }

  await markInvitationDeclinedIfPending(db, invitation.id);

  logger.info("team_invitation.declined", { invitationId: invitation.id });
};

// Remove a member from the team. The caller is either:
//   - the captain (removing another member; cannot remove themselves — must disband)
//   - the member themselves (leaving voluntarily)
// In either case the team must be forming. Captain cannot leave: returns team_captain_cannot_leave.
type RemovableMembership = {
  id: string;
  teamId: string;
  userId: string;
  role: "captain" | "member";
  status: "active" | "removed";
};

const loadMembershipById = async (
  db: DbOrTx,
  membershipId: string,
): Promise<RemovableMembership | null> => {
  const [membership] = await db
    .select({
      id: teamMemberships.id,
      teamId: teamMemberships.teamId,
      userId: teamMemberships.userId,
      role: teamMemberships.role,
      status: teamMemberships.status,
    })
    .from(teamMemberships)
    .where(eq(teamMemberships.id, membershipId))
    .limit(1);
  return membership ?? null;
};

// The checks run twice: once before the transaction as a fast refusal, and again on the rows read
// under the team row lock, which are the ones the write is decided on.
const assertCallerMayRemoveMember = (
  team: { status: TeamRecord["status"]; captainId: string },
  membership: RemovableMembership | null,
  teamId: string,
  callerUserId: string,
): { byCaptain: boolean } => {
  assertTeamForming(team);

  if (!membership || membership.teamId !== teamId) {
    throw new TeamError("team_membership_not_found", "Team membership not found");
  }

  if (membership.status !== "active") {
    throw new TeamError("team_member_not_in_team", "Member is no longer on this team");
  }

  if (membership.role === "captain") {
    // Captain cannot leave — must disband. Distinct error code so the UI can route the user.
    throw new TeamError(
      "team_captain_cannot_leave",
      "Captain cannot leave the team; disband the team instead",
    );
  }

  const isSelfRemove = membership.userId === callerUserId;
  const isCaptainRemove = team.captainId === callerUserId;
  if (!isSelfRemove && !isCaptainRemove) {
    throw new TeamError(
      "team_forbidden",
      "Only the captain or the member themselves may remove a member",
    );
  }

  return { byCaptain: isCaptainRemove && !isSelfRemove };
};

export const removeTeamMember = async (
  callerUserId: string,
  teamId: string,
  membershipId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  const team = await loadTeamById(teamId, db);
  if (!team) throw new TeamError("team_not_found", "Team not found");
  const fastMembership = await loadMembershipById(db, membershipId);
  assertCallerMayRemoveMember(team, fastMembership, teamId, callerUserId);

  const { byCaptain, lapsedOfferIds } = await db.transaction(async (tx) => {
    await acquireCompetitionParticipationLock(tx, team.competitionId);
    const lockedTeam = await lockTeamRow(tx, teamId);
    if (!lockedTeam) throw new TeamError("team_not_found", "Team not found");

    const membership = await loadMembershipById(tx, membershipId);
    const checked = assertCallerMayRemoveMember(lockedTeam, membership, teamId, callerUserId);

    const removed = await tx
      .update(teamMemberships)
      .set({ status: "removed" })
      .where(
        and(
          eq(teamMemberships.id, membershipId),
          eq(teamMemberships.status, "active"),
          eq(teamMemberships.role, "member"),
        ),
      )
      .returning({ id: teamMemberships.id });
    if (removed.length !== 1) {
      throw new TeamError("team_member_not_in_team", "Member is no longer on this team");
    }

    const lapsed = await lapseOpenCaptainOffersFor(tx, teamId, membership!.userId, now);
    return { byCaptain: checked.byCaptain, lapsedOfferIds: lapsed };
  });

  await announceCaptainOffersLapsed(lapsedOfferIds);

  logger.info("team_membership.removed", { teamId, membershipId, byCaptain });
};
