import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/expired-team-reopen-service");

// A team whose payment deadline passed stays submitted with every registration cancelled, so its
// captain cannot register it again. While it still could register, it is put back to forming.

import { and, eq, exists, gt, ne, not } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitions,
  financePaymentEvents,
  financePayments,
  institutions,
  teams,
  users,
} from "@/server/db/schema";
import { PAYMENT_EXPIRY_CANCELLATION_REASON } from "@/lib/finance/registration-cancellation";
import { acquireCompetitionParticipationLock } from "@/server/competitions/competition-participation-lock";
import {
  findAnyTeamRegistrationRow,
  hasSubmittedPaymentProof,
} from "@/server/finance/paid-registration";
import { isPublishedAndNotCancelledOrDeleted } from "@/server/teams/registered-team";
import { teamCabang, teamCabangJoinOn, teamRegistrationCloseSql } from "@/server/teams/team-cabang";
import { setSubmittedTeamToForming } from "@/server/teams/team-registration-service";
import { lockTeamRow } from "@/server/teams/team-row-lock";
import { logger } from "@/lib/logger";

type LapsedTeam = { id: string; competitionId: string };

const canTeamStillRegister = async (teamId: string, now: Date, db: Database): Promise<boolean> => {
  const [row] = await db
    .select({
      competitionStatus: competitions.status,
      cancelledAt: competitions.cancelledAt,
      deletedAt: competitions.deletedAt,
      frozenAt: competitions.frozenAt,
      dateCheckRequiredAt: competitions.dateCheckRequiredAt,
      cabangCancelledAt: teamCabang.cancelledAt,
      closesAt: teamRegistrationCloseSql(),
    })
    .from(teams)
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .innerJoin(teamCabang, teamCabangJoinOn())
    .where(eq(teams.id, teamId))
    .limit(1);

  if (!row) return false;
  const isCompetitionOpen = isPublishedAndNotCancelledOrDeleted({
    status: row.competitionStatus,
    cancelledAt: row.cancelledAt,
    deletedAt: row.deletedAt,
  });
  if (!isCompetitionOpen || row.frozenAt !== null || row.dateCheckRequiredAt !== null) return false;
  if (row.cabangCancelledAt !== null) return false;
  return row.closesAt !== null && row.closesAt.getTime() > now.getTime();
};

// True when the team holds no registration and its latest cancellation is the one that a payment's
// expiry wrote, matched by the time of the `expired` event.
const didPaymentExpiryEndTeamRegistration = async (
  teamId: string,
  db: Database,
): Promise<boolean> => {
  const rows = await db
    .select({
      status: competitionRegistrations.status,
      cancellationReason: competitionRegistrations.cancellationReason,
      cancelledAt: competitionRegistrations.cancelledAt,
    })
    .from(competitionRegistrations)
    .where(eq(competitionRegistrations.teamId, teamId));

  if (rows.some((row) => row.status !== "cancelled")) return false;
  const latestCancelledAt = Math.max(...rows.map((row) => row.cancelledAt?.getTime() ?? 0));
  const expiryTimes = rows
    .filter((row) => row.cancellationReason === PAYMENT_EXPIRY_CANCELLATION_REASON)
    .map((row) => row.cancelledAt?.getTime());
  if (!expiryTimes.includes(latestCancelledAt)) return false;

  const expiredEvents = await db
    .select({ occurredAt: financePaymentEvents.occurredAt })
    .from(financePaymentEvents)
    .innerJoin(financePayments, eq(financePayments.id, financePaymentEvents.paymentId))
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .where(
      and(
        eq(competitionRegistrations.teamId, teamId),
        eq(financePaymentEvents.eventType, "expired"),
      ),
    );

  return expiredEvents.some((event) => event.occurredAt.getTime() === latestCancelledAt);
};

const hasTeamSentAnyPaymentProof = async (teamId: string, db: Database): Promise<boolean> => {
  const registrationId = await findAnyTeamRegistrationRow(teamId, db);
  if (registrationId === null) return false;
  return hasSubmittedPaymentProof(registrationId, db);
};

/**
 * Every condition of the reopen except the team's own status, which each caller reads itself.
 */
export const meetsReopenConditions = async (
  teamId: string,
  now: Date,
  db: Database = getDb(),
): Promise<boolean> => {
  if (!(await didPaymentExpiryEndTeamRegistration(teamId, db))) return false;
  if (await hasTeamSentAnyPaymentProof(teamId, db)) return false;
  return canTeamStillRegister(teamId, now, db);
};

/**
 * Whether the team of this registration may register again, for the notice of its expiry. The pass
 * may have run before the notice is written, so a forming team counts too. A suspended institution
 * takes no new registration, so the answer is no while it lasts.
 */
export const mayExpiredTeamRegisterAgain = async (
  registrationId: string,
  now: Date,
  db: Database = getDb(),
): Promise<boolean> => {
  const [team] = await db
    .select({
      id: teams.id,
      status: teams.status,
      captainStatus: users.status,
      institutionSuspendedAt: institutions.suspendedAt,
    })
    .from(competitionRegistrations)
    .innerJoin(teams, eq(teams.id, competitionRegistrations.teamId))
    .innerJoin(users, eq(users.id, teams.captainId))
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(eq(competitionRegistrations.id, registrationId))
    .limit(1);

  if (!team) return false;
  if (team.status !== "submitted" && team.status !== "forming") return false;
  if (team.captainStatus === "deactivated") return false;
  if (team.institutionSuspendedAt !== null) return false;
  return meetsReopenConditions(team.id, now, db);
};

// Over-inclusive on purpose: every condition is read again under the lock of the team's competition.
// A passed close is left out here already, so that such a team takes no lock on every run.
const selectLapsedTeams = async (now: Date, db: Database): Promise<LapsedTeam[]> => {
  const expiredRow = db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teams.id),
        eq(competitionRegistrations.cancellationReason, PAYMENT_EXPIRY_CANCELLATION_REASON),
      ),
    );
  const liveRow = db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        eq(competitionRegistrations.teamId, teams.id),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  return db
    .select({ id: teams.id, competitionId: teams.competitionId })
    .from(teams)
    .innerJoin(teamCabang, teamCabangJoinOn())
    .where(
      and(
        eq(teams.status, "submitted"),
        gt(teamCabang.registrationEndAt, now),
        exists(expiredRow),
        not(exists(liveRow)),
      ),
    );
};

const reopenLapsedTeam = async (team: LapsedTeam, now: Date, db: Database): Promise<boolean> =>
  db.transaction(async (tx) => {
    const scoped = tx as unknown as Database;
    await acquireCompetitionParticipationLock(tx, team.competitionId);
    const lockedTeam = await lockTeamRow(tx, team.id);
    if (lockedTeam?.status !== "submitted") return false;
    // A return commits, so this stays above the status change.
    if (!(await meetsReopenConditions(team.id, now, scoped))) return false;
    return setSubmittedTeamToForming(tx, team.id, now);
  });

/**
 * Puts every lapsed team that can still register back to forming, one transaction per team, and
 * returns how many.
 */
export const reopenExpiredTeams = async (
  now: Date = new Date(),
  db: Database = getDb(),
): Promise<number> => {
  const lapsedTeams = await selectLapsedTeams(now, db);
  let reopened = 0;

  for (const team of lapsedTeams) {
    try {
      if (!(await reopenLapsedTeam(team, now, db))) continue;
      reopened += 1;
      logger.info("team.reopen.team_opened", {
        teamId: team.id,
        competitionId: team.competitionId,
      });
    } catch (error) {
      logger.warn("team.reopen.team_failed", {
        teamId: team.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return reopened;
};
