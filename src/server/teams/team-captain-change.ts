import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-captain-change");

import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { teamMemberships, teams, type TeamMembershipRole } from "@/server/db/schema";
import { moveTeamDocumentRequestsToCaptain } from "@/server/registration-documents/registration-document-service";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type TeamCaptainChangeInput = {
  teamId: string;
  fromUserId: string;
  toUserId: string;
  newCaptainRegistrationId: string | null;
};

const changeActiveMembershipRole = async (
  tx: TransactionClient,
  teamId: string,
  userId: string,
  from: TeamMembershipRole,
  to: TeamMembershipRole,
): Promise<boolean> => {
  const changed = await tx
    .update(teamMemberships)
    .set({ role: to })
    .where(
      and(
        eq(teamMemberships.teamId, teamId),
        eq(teamMemberships.userId, userId),
        eq(teamMemberships.role, from),
        eq(teamMemberships.status, "active"),
      ),
    )
    .returning({ id: teamMemberships.id });
  return changed.length === 1;
};

const pointTeamAtNewCaptain = async (
  tx: TransactionClient,
  teamId: string,
  fromUserId: string,
  toUserId: string,
): Promise<boolean> => {
  const moved = await tx
    .update(teams)
    .set({ captainId: toUserId, updatedAt: sql`now()` })
    .where(and(eq(teams.id, teamId), eq(teams.captainId, fromUserId)))
    .returning({ id: teams.id });
  return moved.length === 1;
};

/**
 * Hands the captain role of a team from one active member to another, and moves the team's open
 * documents to the new captain's live registration row when one is given. The caller holds the team
 * row lock and throws its own conflict on "conflict", which rolls the transaction back. The old
 * captain is demoted before the new one is promoted: the database holds one active captain per team
 * and the index is not deferrable.
 */
export const changeTeamCaptain = async (
  tx: TransactionClient,
  input: TeamCaptainChangeInput,
): Promise<"changed" | "conflict"> => {
  const { teamId, fromUserId, toUserId, newCaptainRegistrationId } = input;

  if (!(await changeActiveMembershipRole(tx, teamId, fromUserId, "captain", "member"))) {
    return "conflict";
  }
  if (!(await changeActiveMembershipRole(tx, teamId, toUserId, "member", "captain"))) {
    return "conflict";
  }
  if (!(await pointTeamAtNewCaptain(tx, teamId, fromUserId, toUserId))) {
    return "conflict";
  }

  if (newCaptainRegistrationId !== null) {
    await moveTeamDocumentRequestsToCaptain(tx, teamId, newCaptainRegistrationId);
  }
  return "changed";
};
