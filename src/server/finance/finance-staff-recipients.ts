import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/finance-staff-recipients");

import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { users } from "@/server/db/schema";
import type { AppLanguage } from "@/lib/language/app-languages";

export const listFinanceStaffRecipients = async (
  db: Database,
): Promise<{ id: string; email: string; language: AppLanguage }[]> =>
  db
    .select({ id: users.id, email: users.email, language: users.language })
    .from(users)
    .where(
      and(
        eq(users.role, "finance_ops"),
        eq(users.status, "active"),
        isNull(users.suspendedAt),
        isNotNull(users.emailVerified),
      ),
    )
    .orderBy(asc(users.id));
