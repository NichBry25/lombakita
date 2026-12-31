import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/candidate-registrations/own-registrations-read");

// The reads of a person's own registrations and of the teams that are not registered yet. Neither
// reads or writes what the person has seen. userId must be the person who asks: callers enforce
// authorization.

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  registrationCabangTitleSql,
  registrationCloseOfCabangSql,
} from "@/server/candidate-registrations/registration-cabang-facts-sql";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  institutions,
  teamMemberships,
  teams,
  type CompetitionRegistrationStatus,
  type CompetitionRegistrationType,
} from "@/server/db/schema";
import { repostCategoryCountSql } from "@/server/reposts/repost-public-sql";
import { registrationCabangJoinOn } from "@/server/submissions/submission-window-sql";

export const OWN_REGISTRATIONS_PAGE_SIZE = 10;
const OPEN_TEAMS_LIMIT = 20;

export type OwnRegistration = {
  registrationId: string;
  competitionTitle: string;
  // Null for a lomba with one cabang.
  cabangTitle: string | null;
  registrationType: CompetitionRegistrationType;
  status: CompetitionRegistrationStatus;
  cancellationReason: string | null;
  teamName: string | null;
  // Whether the person is an active member of the team of the row. Null for a solo row.
  isOnTeam: boolean | null;
  registeredAt: Date;
  cancelledAt: Date | null;
};

export type OwnRegistrationsPage = { registrations: OwnRegistration[]; total: number };

export type OwnTeamNotRegistered = {
  competitionTitle: string;
  cabangTitle: string | null;
  teamName: string;
  isCaptain: boolean;
  registrationEndAt: Date | null;
  institutionSlug: string;
  competitionSlug: string;
  categoryId: string;
  hasSeveralCabang: boolean;
  isPublic: boolean;
};

const isOnTeamSql = (userId: string) =>
  sql<boolean | null>`case when ${competitionRegistrations.teamId} is null then null else exists (
    select 1 from ${teamMemberships}
    where ${teamMemberships.teamId} = ${competitionRegistrations.teamId}
      and ${teamMemberships.userId} = ${userId}
      and ${teamMemberships.status} = 'active'
  ) end`;

const selectRegistrations = (userId: string, db: Database) =>
  db
    .select({
      registrationId: competitionRegistrations.id,
      competitionTitle: competitions.title,
      cabangTitle: registrationCabangTitleSql(),
      registrationType: competitionRegistrations.registrationType,
      status: competitionRegistrations.status,
      cancellationReason: competitionRegistrations.cancellationReason,
      teamName: teams.name,
      isOnTeam: isOnTeamSql(userId),
      registeredAt: competitionRegistrations.registeredAt,
      cancelledAt: competitionRegistrations.cancelledAt,
    })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .leftJoin(competitionCategories, registrationCabangJoinOn())
    .leftJoin(teams, eq(teams.id, competitionRegistrations.teamId));

export const listOwnRegistrations = async (
  userId: string,
  page: number,
  db: Database = getDb(),
): Promise<OwnRegistrationsPage> => {
  const ownRows = and(
    eq(competitionRegistrations.studentId, userId),
    isNull(competitions.deletedAt),
  );
  const offset = (page - 1) * OWN_REGISTRATIONS_PAGE_SIZE;
  const registrations = await selectRegistrations(userId, db)
    .where(ownRows)
    .orderBy(desc(competitionRegistrations.createdAt), desc(competitionRegistrations.id))
    .limit(OWN_REGISTRATIONS_PAGE_SIZE)
    .offset(offset);

  const [counted] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .where(ownRows);

  return { registrations, total: counted?.total ?? 0 };
};

export const readOwnRegistration = async (
  userId: string,
  registrationId: string,
  db: Database = getDb(),
): Promise<OwnRegistration | null> => {
  const ownRow = and(
    eq(competitionRegistrations.id, registrationId),
    eq(competitionRegistrations.studentId, userId),
    isNull(competitions.deletedAt),
  );
  const [row] = await selectRegistrations(userId, db).where(ownRow).limit(1);

  return row ?? null;
};

export const listOwnTeamsNotRegistered = async (
  userId: string,
  db: Database = getDb(),
): Promise<OwnTeamNotRegistered[]> => {
  const rows = await db
    .select({
      competitionTitle: competitions.title,
      cabangTitle: registrationCabangTitleSql(),
      teamName: teams.name,
      captainId: teams.captainId,
      registrationEndAt: registrationCloseOfCabangSql(),
      institutionSlug: institutions.slug,
      competitionSlug: competitions.slug,
      categoryId: teams.categoryId,
      cabangCount: repostCategoryCountSql,
      isPublic: sql<boolean>`${buildPublicVisibilityCondition()}`,
    })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .innerJoin(competitions, eq(competitions.id, teams.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .leftJoin(
      competitionCategories,
      and(
        eq(competitionCategories.id, teams.categoryId),
        eq(competitionCategories.competitionId, teams.competitionId),
      ),
    )
    .where(
      and(
        eq(teamMemberships.userId, userId),
        eq(teamMemberships.status, "active"),
        eq(teams.status, "forming"),
        isNull(competitions.deletedAt),
      ),
    )
    .orderBy(desc(teams.createdAt), desc(teams.id))
    .limit(OPEN_TEAMS_LIMIT);

  return rows.map(({ captainId, cabangCount, ...team }) => ({
    ...team,
    isCaptain: captainId === userId,
    hasSeveralCabang: cabangCount >= 2,
  }));
};
