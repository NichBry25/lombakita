import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/registered-team");

// A free team registers once its joined members and open invites reach the minimum, and keeps
// taking invites until registration closes. A paid team takes no invite once registered, and its
// captain can still cancel an open one. These reads and writes define the registered team.

import { and, eq, gt, inArray, lte, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitions,
  teamInvitations,
  teams,
  type CompetitionStatus,
  type TeamStatus,
} from "@/server/db/schema";
import { TeamError } from "@/server/teams/team-core";
import {
  teamCabang,
  teamCabangIsPaidSql,
  teamCabangJoinOn,
  teamMaxTeamSizeSql,
  teamRegistrationCloseSql,
} from "@/server/teams/team-cabang";

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

// A team is registered while it is submitted and holds a confirmed registration. The query this
// goes into must have teams in its FROM.
export const registeredTeamCondition = (): SQL =>
  sql`${eq(teams.status, "submitted")} and exists (select 1 from ${competitionRegistrations} where ${eq(competitionRegistrations.teamId, teams.id)} and ${eq(competitionRegistrations.status, "confirmed")})`;

// Tells what an accept does if it succeeds. The accept itself checks the team's registration and
// the close.
export const acceptJoinsRegisteredTeam = (team: {
  status: TeamStatus;
  cabangIsPaid: boolean;
}): boolean => team.status === "submitted" && !team.cabangIsPaid;

export type RegisteredFreeTeamLimits = { closesAt: Date; maxTeamSize: number | null };

export const isPublishedAndNotCancelledOrDeleted = (competition: {
  status: CompetitionStatus;
  cancelledAt: Date | null;
  deletedAt: Date | null;
}): boolean =>
  competition.status === "published" &&
  competition.cancelledAt === null &&
  competition.deletedAt === null;

// Throws the TeamError a refused request answers with.
const assertRegisteredTeamOpen = async (
  db: DbOrTx,
  teamId: string,
  now: Date,
  paidTeams: "refused" | "admitted",
): Promise<RegisteredFreeTeamLimits> => {
  const [row] = await db
    .select({
      teamStatus: teams.status,
      competitionStatus: competitions.status,
      cancelledAt: competitions.cancelledAt,
      deletedAt: competitions.deletedAt,
      isPaid: teamCabangIsPaidSql(),
      registrationEndAt: teamRegistrationCloseSql(),
      maxTeamSize: teamMaxTeamSizeSql(),
      isRegistered: sql<boolean>`${registeredTeamCondition()}`,
    })
    .from(teams)
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .leftJoin(teamCabang, teamCabangJoinOn())
    .where(eq(teams.id, teamId))
    .limit(1);

  if (!row) {
    throw new TeamError("team_not_found", "Team not found");
  }
  if (row.teamStatus !== "submitted") {
    throw new TeamError("team_state_conflict", "Team state changed. Reload and retry.");
  }
  // A team of a paid cabang still needs every member joined before it registers, so it takes no new member after.
  if (row.isPaid && paidTeams === "refused") {
    throw new TeamError("team_not_forming", "Team is no longer in forming state");
  }
  if (
    !isPublishedAndNotCancelledOrDeleted({
      status: row.competitionStatus,
      cancelledAt: row.cancelledAt,
      deletedAt: row.deletedAt,
    })
  ) {
    throw new TeamError(
      "team_competition_not_published",
      "Competition is not open for team registration",
    );
  }
  // The close is read live, so an invite whose stored expiry is later is still refused.
  if (row.registrationEndAt === null || row.registrationEndAt.getTime() <= now.getTime()) {
    throw new TeamError(
      "team_competition_registration_closed",
      "Registration window for this competition has closed",
    );
  }
  if (!row.isRegistered) {
    throw new TeamError("team_not_forming", "Team has no confirmed registration");
  }

  return { closesAt: row.registrationEndAt, maxTeamSize: row.maxTeamSize };
};

// The invite and the accept call this under the competition's participation lock, so their
// answer holds until commit.
export const assertRegisteredFreeTeamOpen = (
  db: DbOrTx,
  teamId: string,
  now: Date,
): Promise<RegisteredFreeTeamLimits> => assertRegisteredTeamOpen(db, teamId, now, "refused");

// Cancelling an invite adds nobody, so a registered paid team may do it too.
export const assertRegisteredTeamTakesInviteCancel = async (
  db: DbOrTx,
  teamId: string,
  now: Date,
): Promise<void> => {
  await assertRegisteredTeamOpen(db, teamId, now, "admitted");
};

// An invite already expired when the team registers can never be accepted, so it is cancelled
// here, and the registered team holds only invites that expire at the close.
export const cancelExpiredTeamInvitations = async (
  tx: DbOrTx,
  teamId: string,
  now: Date,
): Promise<void> => {
  await tx
    .update(teamInvitations)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(teamInvitations.teamId, teamId),
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
        lte(teamInvitations.expiresAt, now),
      ),
    );
};

export const setOpenTeamInvitationsExpiryToClose = async (
  tx: DbOrTx,
  teamId: string,
  closesAt: Date,
  now: Date,
): Promise<void> => {
  await tx
    .update(teamInvitations)
    .set({ expiresAt: closesAt })
    .where(
      and(
        eq(teamInvitations.teamId, teamId),
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
        gt(teamInvitations.expiresAt, now),
      ),
    );
};
