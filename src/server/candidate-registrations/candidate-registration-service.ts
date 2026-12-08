import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/candidate-registrations/candidate-registration-service");

// Read-only services for the candidate participation dashboard.
// Depends on competition_registrations rows produced by the individual and team registration paths.
// No mutations. userId must always be session.user.id — callers enforce authorization.

import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  institutions,
  teams,
  type CompetitionMode,
} from "@/server/db/schema";
import {
  registrationCabangJoinOn,
  registrationSubmissionClosesAtSql,
} from "@/server/submissions/submission-window-sql";
import {
  registrationCabangTitleSql,
  registrationCloseOfCabangSql,
} from "@/server/candidate-registrations/registration-cabang-facts-sql";

export type IndividualRegistrationSummary = {
  id: string;
  competitionId: string;
  registrationStatus: "confirmed" | "cancelled" | "pending_payment";
  registeredAt: Date;
  cancelledAt: Date | null;
  createdAt: Date;
  competitionTitle: string;
  competitionSlug: string;
  competitionMode: CompetitionMode | null;
  categoryId: string | null;
  cabangTitle: string | null;
  registrationEndAt: Date | null;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  submissionClosesAt: Date | null;
  institutionSlug: string;
  // A private storage key. A page that shows the logo turns it into a signed address.
  institutionLogoR2Key: string | null;
};

export type TeamRegistrationSummary = IndividualRegistrationSummary & {
  teamId: string;
  teamName: string;
  teamStatus: "forming" | "submitted" | "cancelled";
  isCaptain: boolean;
};

const INDIVIDUAL_COLUMNS = {
  id: competitionRegistrations.id,
  competitionId: competitionRegistrations.competitionId,
  registrationStatus: competitionRegistrations.status,
  registeredAt: competitionRegistrations.registeredAt,
  cancelledAt: competitionRegistrations.cancelledAt,
  createdAt: competitionRegistrations.createdAt,
  competitionTitle: competitions.title,
  competitionSlug: competitions.slug,
  competitionMode: competitions.mode,
  categoryId: competitionRegistrations.categoryId,
  cabangTitle: registrationCabangTitleSql(),
  registrationEndAt: registrationCloseOfCabangSql(),
  eventStartAt: competitions.eventStartAt,
  eventEndAt: competitions.eventEndAt,
  submissionClosesAt: registrationSubmissionClosesAtSql(),
  institutionSlug: institutions.slug,
  institutionLogoR2Key: institutions.logoR2Key,
} as const;

const TEAM_COLUMNS = {
  id: competitionRegistrations.id,
  competitionId: competitionRegistrations.competitionId,
  registrationStatus: competitionRegistrations.status,
  registeredAt: competitionRegistrations.registeredAt,
  cancelledAt: competitionRegistrations.cancelledAt,
  createdAt: competitionRegistrations.createdAt,
  competitionTitle: competitions.title,
  competitionSlug: competitions.slug,
  competitionMode: competitions.mode,
  categoryId: competitionRegistrations.categoryId,
  cabangTitle: registrationCabangTitleSql(),
  registrationEndAt: registrationCloseOfCabangSql(),
  eventStartAt: competitions.eventStartAt,
  eventEndAt: competitions.eventEndAt,
  submissionClosesAt: registrationSubmissionClosesAtSql(),
  institutionSlug: institutions.slug,
  institutionLogoR2Key: institutions.logoR2Key,
  teamId: competitionRegistrations.teamId,
  teamName: teams.name,
  teamStatus: teams.status,
  captainId: teams.captainId,
} as const;

// Returns all individual registrations for a candidate (all statuses, newest first, limit 10).
// Soft-deleted competitions are excluded. Callers must pass session.user.id as userId.
export const listCandidateIndividualRegistrations = async (
  userId: string,
  db: Database = getDb(),
): Promise<IndividualRegistrationSummary[]> => {
  const rows = await db
    .select(INDIVIDUAL_COLUMNS)
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .leftJoin(competitionCategories, registrationCabangJoinOn())
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitionRegistrations.studentId, userId),
        eq(competitionRegistrations.registrationType, "individual"),
        isNull(competitions.deletedAt),
      ),
    )
    .orderBy(desc(competitionRegistrations.createdAt))
    .limit(10);

  return rows as unknown as IndividualRegistrationSummary[];
};

// Returns all team registrations for a candidate (all statuses, newest first, limit 10).
// isCaptain is derived by comparing teams.captainId against userId — no additional query.
// Soft-deleted competitions are excluded. Callers must pass session.user.id as userId.
export const listCandidateTeamRegistrations = async (
  userId: string,
  db: Database = getDb(),
): Promise<TeamRegistrationSummary[]> => {
  const rows = await db
    .select(TEAM_COLUMNS)
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .leftJoin(competitionCategories, registrationCabangJoinOn())
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(teams, eq(teams.id, competitionRegistrations.teamId!))
    .where(
      and(
        eq(competitionRegistrations.studentId, userId),
        eq(competitionRegistrations.registrationType, "team"),
        isNull(competitions.deletedAt),
      ),
    )
    .orderBy(desc(competitionRegistrations.createdAt))
    .limit(10);

  return rows.map((row) => ({
    id: row.id,
    competitionId: row.competitionId,
    registrationStatus: row.registrationStatus,
    registeredAt: row.registeredAt,
    cancelledAt: row.cancelledAt,
    createdAt: row.createdAt,
    competitionTitle: row.competitionTitle,
    competitionSlug: row.competitionSlug,
    competitionMode: row.competitionMode,
    categoryId: row.categoryId,
    cabangTitle: row.cabangTitle,
    registrationEndAt: row.registrationEndAt,
    eventStartAt: row.eventStartAt,
    eventEndAt: row.eventEndAt,
    submissionClosesAt: row.submissionClosesAt,
    institutionSlug: row.institutionSlug,
    institutionLogoR2Key: row.institutionLogoR2Key,
    teamId: row.teamId as string,
    teamName: row.teamName,
    teamStatus: row.teamStatus,
    isCaptain: row.captainId === userId,
  }));
};
