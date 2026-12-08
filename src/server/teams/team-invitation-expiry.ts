import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/teams/team-invitation-expiry");

import { and, eq, gt, inArray } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { teamInvitations, teams } from "@/server/db/schema";

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

// An open invite of a team in a cabang expires at that cabang's registration close. Runs in the
// cabang save's transaction, under the participation lock, so no open invite keeps the old close.
export const moveOpenTeamInvitationsOfCabangToClose = async (
  tx: DbOrTx,
  competitionId: string,
  categoryId: string,
  closesAt: Date,
  now: Date,
): Promise<void> => {
  const cabangTeamIds = tx
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.competitionId, competitionId), eq(teams.categoryId, categoryId)));

  await tx
    .update(teamInvitations)
    .set({ expiresAt: closesAt })
    .where(
      and(
        inArray(teamInvitations.status, ["pending", "pending_claim"]),
        gt(teamInvitations.expiresAt, now),
        inArray(teamInvitations.teamId, cabangTeamIds),
      ),
    );
};
