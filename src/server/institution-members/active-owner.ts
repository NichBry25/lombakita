import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { institutionMemberships, users } from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/institution-members/active-owner");

// True when the user holds an active institution_owner membership of this institution and the
// account is active and not suspended. countActiveOwners counts memberships alone, so the two can
// differ.
export const isActingOwner = async (
  db: Database,
  userId: string,
  institutionId: string,
): Promise<boolean> => {
  const [row] = await db
    .select({ id: institutionMemberships.id })
    .from(institutionMemberships)
    .innerJoin(users, eq(users.id, institutionMemberships.userId))
    .where(
      and(
        eq(institutionMemberships.institutionId, institutionId),
        eq(institutionMemberships.userId, userId),
        eq(institutionMemberships.membershipRole, "institution_owner"),
        eq(institutionMemberships.status, "active"),
        eq(users.status, "active"),
        isNull(users.suspendedAt),
      ),
    )
    .limit(1);

  return row !== undefined;
};
