import { eq } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { teams, type TeamStatus } from "@/server/db/schema";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type LockedTeam = {
  id: string;
  competitionId: string;
  captainId: string;
  status: TeamStatus;
};

// Locks the team row for the rest of the transaction and returns it as it stands now. A write that
// turns on who the captain is takes this lock after the competition participation lock and before
// the payment anchor row lock, then reads captain_id from the returned row.
export const lockTeamRow = async (
  tx: TransactionClient,
  teamId: string,
): Promise<LockedTeam | null> => {
  const [team] = await tx
    .select({
      id: teams.id,
      competitionId: teams.competitionId,
      captainId: teams.captainId,
      status: teams.status,
    })
    .from(teams)
    .where(eq(teams.id, teamId))
    .for("update");

  return team ?? null;
};
