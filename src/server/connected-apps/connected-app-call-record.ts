import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/connected-apps/connected-app-call-record");

import { reportUnavailableConnectedApps } from "@/server/connected-apps/connected-app-grant-service";
import { type Database, getDb } from "@/server/db/client";
import { connectedAppCalls } from "@/server/db/schema";

export type ConnectedAppCall = {
  grantId: string;
  tool: string;
  outcome: (typeof connectedAppCalls.$inferSelect)["outcome"];
};

/** Writes the row of one tool call an app made for a person. Throws when it cannot be written. */
export const writeConnectedAppCall = async (
  db: Database,
  call: ConnectedAppCall,
): Promise<void> => {
  await db.insert(connectedAppCalls).values(call);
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
