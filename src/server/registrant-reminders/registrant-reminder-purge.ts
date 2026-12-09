import { lt, sql } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { registrantReminders } from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrant-reminders/registrant-reminder-purge");

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

// A reminder whose due time passed more than a week ago can no longer matter to a sweep.
export const purgeRegistrantRemindersDueMoreThanSevenDaysAgo = async (
  executor: Database | TransactionClient,
): Promise<number> => {
  const purged = await executor
    .delete(registrantReminders)
    .where(lt(registrantReminders.dueFor, sql`now() - interval '7 days'`))
    .returning({ categoryId: registrantReminders.categoryId });
  return purged.length;
};
