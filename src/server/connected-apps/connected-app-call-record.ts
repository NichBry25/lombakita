import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-call-record");

import { and, count, eq, gt, sql } from "drizzle-orm";
import { reportUnavailableConnectedApps } from "@/server/connected-apps/connected-app-grant-service";
import { type Database, getDb } from "@/server/db/client";
import { connectedAppCalls, connectedAppGrants } from "@/server/db/schema";

export type ConnectedAppCall = {
  grantId: string;
  tool: string;
  outcome: (typeof connectedAppCalls.$inferSelect)["outcome"];
  // The competition the call wrote to. A call that wrote none names none.
  competitionId?: string;
};

/** Writes the row of one tool call an app made for a person. Throws when it cannot be written. */
export const writeConnectedAppCall = async (
  db: Database,
  call: ConnectedAppCall,
): Promise<void> => {
  await db.insert(connectedAppCalls).values(call);
};

/**
 * The calls of this tool that were answered for this user in the last 24 hours by the clock of the
 * database, over every connection of the user, the ended ones included.
 */
export const countAnsweredCallsOfLastDay = async (
  db: Database,
  { userId, tool }: { userId: string; tool: string },
): Promise<number> => {
  const [row] = await db
    .select({ calls: count() })
    .from(connectedAppCalls)
    .innerJoin(connectedAppGrants, eq(connectedAppGrants.id, connectedAppCalls.grantId))
    .where(
      and(
        eq(connectedAppGrants.userId, userId),
        eq(connectedAppCalls.tool, tool),
        eq(connectedAppCalls.outcome, "answered"),
        gt(connectedAppCalls.createdAt, sql`now() - interval '24 hours'`),
      ),
    );
  return row!.calls;
};

/** Writes the row outside any transaction. False when it cannot be written. */
export const recordConnectedAppCall = async (call: ConnectedAppCall): Promise<boolean> => {
  try {
    await writeConnectedAppCall(getDb(), call);
    return true;
  } catch (error) {
    reportUnavailableConnectedApps("mcp_call_record", error);
    return false;
  }
};
