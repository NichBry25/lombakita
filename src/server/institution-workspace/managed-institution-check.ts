import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/institution-workspace/managed-institution-check");

import { and, eq, inArray } from "drizzle-orm";
import { MEMBER_ROLES } from "@/server/competitions/competition-access";
import { type Database, getDb } from "@/server/db/client";
import { institutionMemberships } from "@/server/db/schema";

/** The memberships in which the user is an active owner or staff member. */
export const managingMembershipsOf = (userId: string) =>
  and(
    eq(institutionMemberships.userId, userId),
    eq(institutionMemberships.status, "active"),
    inArray(institutionMemberships.membershipRole, [...MEMBER_ROLES]),
  );

/** Whether the account is an active owner or staff member of any institution. */
export const managesAnInstitution = async (
  userId: string,
  db: Database = getDb(),
): Promise<boolean> => {
  const [membership] = await db
    .select({ id: institutionMemberships.id })
    .from(institutionMemberships)
    .where(managingMembershipsOf(userId))
    .limit(1);

  return Boolean(membership);
};
