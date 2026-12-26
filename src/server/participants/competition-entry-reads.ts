import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/participants/competition-entry-reads");

import { and, eq, inArray, isNotNull, ne, or } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitionRegistrations, teamMemberships } from "@/server/db/schema";
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";

type DbOrTx = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

// A user holds an entry in a competition (DEC-0287) through an own registration that is not
// cancelled, or an active membership of a team of the competition that has a registration that is
// not cancelled.
/** Which of these competitions the user holds an entry in. */
export const listCompetitionIdsWithEntry = async (
  db: DbOrTx,
  userId: string,
  competitionIds: string[],
): Promise<Set<string>> => {
  if (competitionIds.length === 0) return new Set();

  const rows = await db
    .select({ competitionId: competitionRegistrations.competitionId })
    .from(competitionRegistrations)
    .leftJoin(
      teamMemberships,
      and(
        eq(teamMemberships.teamId, competitionRegistrations.teamId),
        eq(teamMemberships.userId, userId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .where(
      and(
        inArray(competitionRegistrations.competitionId, competitionIds),
        ne(competitionRegistrations.status, "cancelled"),
        or(eq(competitionRegistrations.studentId, userId), isNotNull(teamMemberships.id)),
      ),
    )
    .groupBy(competitionRegistrations.competitionId);

  return new Set(rows.map((row) => row.competitionId));
};

export const holdsEntryInCompetition = async (
  db: DbOrTx,
  userId: string,
  competitionId: string,
): Promise<boolean> => {
  const enteredIds = await listCompetitionIdsWithEntry(db, userId, [competitionId]);
  return enteredIds.has(competitionId);
};

/** Refuses a host who holds an entry in the competition, with the caller's own error class. */
export const assertHostHoldsNoEntry = async (
  db: DbOrTx,
  actorUserId: string,
  competitionId: string,
  toError: (code: typeof HOST_IS_ENTRANT_CODE, message: string) => Error,
): Promise<void> => {
  if (await holdsEntryInCompetition(db, actorUserId, competitionId)) {
    throw toError(HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE);
  }
};
