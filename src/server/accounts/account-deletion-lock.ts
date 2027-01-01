import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/accounts/account-deletion-lock");

import { asc, inArray } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { users } from "@/server/db/schema";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

// The account rows a transaction names before it writes rows that point at them. A deletion holds its
// account row FOR UPDATE before it writes the registrations, so taking these first makes one side
// wait while it holds no row the other needs. Never FOR UPDATE here: every join holds the
// participation lock and then waits for the account row.
export const lockAccountRowsAgainstDeletion = async (
  tx: Database | TransactionClient,
  userIds: string[],
): Promise<void> => {
  await tx
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, userIds))
    .orderBy(asc(users.id))
    .for("key share");
};
