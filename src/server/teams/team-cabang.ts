import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-cabang");

// The cabang of a team, for queries that have teams in their FROM and left-join teamCabang on
// teamCabangJoinOn().

import { sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { competitionCategories, competitionCategoryFeeWaves, teams } from "@/server/db/schema";

export const teamCabang = alias(competitionCategories, "team_cabang");

export const teamCabangJoinOn = (): SQL =>
  sql`${teamCabang.id} = ${teams.categoryId} and ${teamCabang.competitionId} = ${teams.competitionId}`;

export const teamRegistrationCloseSql = () =>
  sql<Date | null>`${teamCabang.registrationEndAt}`.mapWith(teamCabang.registrationEndAt);

export const teamMinTeamSizeSql = () => sql<number | null>`${teamCabang.minTeamSize}`;

export const teamMaxTeamSizeSql = () => sql<number | null>`${teamCabang.maxTeamSize}`;

export const teamParticipationConfirmedAtSql = () =>
  sql<Date | null>`${teamCabang.participationConfirmedAt}`.mapWith(
    teamCabang.participationConfirmedAt,
  );

// Whether a team's cabang charges, which is whether it holds a fee wave. The query needs teams in
// its FROM and no join of teamCabang.
export const teamCabangIsPaidSql = () =>
  sql<boolean>`exists (select 1 from ${competitionCategoryFeeWaves} where ${competitionCategoryFeeWaves.categoryId} = ${teams.categoryId})`;
