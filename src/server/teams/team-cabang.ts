import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-cabang");

// The cabang of a team, for queries that have teams and competitions in their FROM and left-join
// teamCabang on teamCabangJoinOn().

import { sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  competitionCategories,
  competitionCategoryFeeWaves,
  competitions,
  teams,
} from "@/server/db/schema";

export const teamCabang = alias(competitionCategories, "team_cabang");

export const teamCabangJoinOn = (): SQL =>
  sql`${teamCabang.id} = ${teams.categoryId} and ${teamCabang.competitionId} = ${teams.competitionId}`;

// A team with no cabang reads the close and the team sizes of its competition.
export const teamRegistrationCloseSql = () =>
  sql<Date | null>`case when ${teams.categoryId} is null then ${competitions.registrationEndAt} else ${teamCabang.registrationEndAt} end`.mapWith(
    competitions.registrationEndAt,
  );

export const teamMinTeamSizeSql = () =>
  sql<
    number | null
  >`case when ${teams.categoryId} is null then ${competitions.minTeamSize} else ${teamCabang.minTeamSize} end`;

export const teamMaxTeamSizeSql = () =>
  sql<
    number | null
  >`case when ${teams.categoryId} is null then ${competitions.maxTeamSize} else ${teamCabang.maxTeamSize} end`;

// A team with no cabang reads the confirmation of its competition.
export const teamParticipationConfirmedAtSql = () =>
  sql<Date | null>`case when ${teams.categoryId} is null then ${competitions.participationConfirmedAt} else ${teamCabang.participationConfirmedAt} end`.mapWith(
    competitions.participationConfirmedAt,
  );

// Whether a team's cabang charges, which is whether it holds a fee wave. A team with no cabang
// reads its competition's fee. The query needs teams and competitions in its FROM and no join of
// teamCabang.
export const teamCabangIsPaidSql = () =>
  sql<boolean>`case when ${teams.categoryId} is null then coalesce(${competitions.feeAmount}, 0) > 0 else exists (select 1 from ${competitionCategoryFeeWaves} where ${competitionCategoryFeeWaves.categoryId} = ${teams.categoryId}) end`;
