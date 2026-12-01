import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-membership-reads");

import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { teamMemberships } from "@/server/db/schema";

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

export const isActiveTeamMember = async (
  db: DbOrTx,
  teamId: string,
  userId: string,
): Promise<boolean> => {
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

  return membership !== undefined;
};

export const listActiveMemberIdsByTeamId = async (
  db: DbOrTx,
  teamIds: string[],
): Promise<Map<string, string[]>> => {
  const memberIdsByTeamId = new Map<string, string[]>();
  if (teamIds.length === 0) return memberIdsByTeamId;

  const rows = await db
    .select({ teamId: teamMemberships.teamId, userId: teamMemberships.userId })
    .from(teamMemberships)
    .where(and(inArray(teamMemberships.teamId, teamIds), eq(teamMemberships.status, "active")));

  for (const row of rows) {
    const memberIds = memberIdsByTeamId.get(row.teamId) ?? [];
    memberIds.push(row.userId);
    memberIdsByTeamId.set(row.teamId, memberIds);
  }
  return memberIdsByTeamId;
};
