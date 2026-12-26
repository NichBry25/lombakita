import { and, eq, isNull, ne } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { institutionMemberships, users } from "@/server/db/schema";
import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/institution-members/active-owner");

// An acting owner holds an active institution_owner membership of this institution on an account
// that is active and not suspended. countActiveOwners counts memberships alone, so the two can
// differ.
const actingOwnersOf = (institutionId: string) =>
  and(
    eq(institutionMemberships.institutionId, institutionId),
    eq(institutionMemberships.membershipRole, "institution_owner"),
    eq(institutionMemberships.status, "active"),
    eq(users.status, "active"),
    isNull(users.suspendedAt),
  );

export const isActingOwner = async (
  db: Database,
  userId: string,
  institutionId: string,
): Promise<boolean> => {
  const [row] = await db
    .select({ id: institutionMemberships.id })
    .from(institutionMemberships)
    .innerJoin(users, eq(users.id, institutionMemberships.userId))
    .where(and(actingOwnersOf(institutionId), eq(institutionMemberships.userId, userId)))
    .limit(1);

  return row !== undefined;
};

export const hasOtherActingOwner = async (
  db: Database,
  userId: string,
  institutionId: string,
): Promise<boolean> => {
  const [row] = await db
    .select({ id: institutionMemberships.id })
    .from(institutionMemberships)
    .innerJoin(users, eq(users.id, institutionMemberships.userId))
    .where(and(actingOwnersOf(institutionId), ne(institutionMemberships.userId, userId)))
    .limit(1);

  return row !== undefined;
};
