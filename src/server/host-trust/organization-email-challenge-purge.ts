import { lt, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { organizationEmailChallenges } from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/host-trust/organization-email-challenge-purge");

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

// The daily send limits count the records of the last 24 hours, so an older record no longer
// counts for anything. It takes a Database or a transaction.
export const purgeOrganizationEmailChallengesOlderThanADay = async (
  executor: Database | TransactionClient,
): Promise<number> => {
  const purged = await executor
    .delete(organizationEmailChallenges)
    .where(lt(organizationEmailChallenges.createdAt, sql`now() - interval '24 hours'`))
    .returning({ id: organizationEmailChallenges.id });
  return purged.length;
};
