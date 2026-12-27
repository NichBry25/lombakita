import { eq } from "drizzle-orm";
import type { AppLanguage } from "@/lib/language/app-languages";
import { getDb, type Database } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/accounts/account-language-service");

export const saveAccountLanguage = async (
  userId: string,
  language: AppLanguage,
  db: Database = getDb(),
): Promise<void> => {
  await db.update(users).set({ language, updatedAt: new Date() }).where(eq(users.id, userId));
};

// Undefined when there is no such account.
export const readAccountLanguage = async (
  userId: string,
  db: Database = getDb(),
): Promise<AppLanguage | undefined> => {
  const [account] = await db
    .select({ language: users.language })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return account?.language;
};
