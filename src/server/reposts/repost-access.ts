import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-access");

import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { institutionMemberships, institutions } from "@/server/db/schema";

type DbOrTx = Pick<Database, "select">;

export type RepostEditor = { userId: string; role: string };

export type RepostForEditCheck = {
  channel: "hosted" | "staff_repost" | "manual_repost";
  institutionId: string;
  claimedAt: Date | null;
  createdByUserId: string | null;
};

export type RepostEditVerdict =
  | { allowed: true }
  | { allowed: false; reason: "repost_claimed" | "forbidden" };

const isInHouseWorkspace = async (db: DbOrTx, institutionId: string): Promise<boolean> => {
  const [row] = await db
    .select({ isHouseWorkspace: institutions.isHouseWorkspace })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  return row?.isHouseWorkspace === true;
};

const isActiveOwnerOrStaff = async (
  db: DbOrTx,
  institutionId: string,
  userId: string,
): Promise<boolean> => {
  const [row] = await db
    .select({ userId: institutionMemberships.userId })
    .from(institutionMemberships)
    .where(
      and(
        eq(institutionMemberships.institutionId, institutionId),
        eq(institutionMemberships.userId, userId),
        eq(institutionMemberships.status, "active"),
        inArray(institutionMemberships.membershipRole, ["institution_owner", "institution_staff"]),
      ),
    )
    .limit(1);
  return row !== undefined;
};

const mayEditUnclaimedHouseRepost = (editor: RepostEditor, repost: RepostForEditCheck): boolean => {
  if (repost.channel === "staff_repost") return editor.role === "platform_ops";
  if (repost.channel === "manual_repost") return editor.userId === repost.createdByUserId;
  return false;
};

/**
 * The one predicate for who may write a repost. While nobody has claimed it and it sits in the
 * house workspace, the poster of a manual repost or platform_ops for a staff repost. Otherwise an
 * active owner or staff member of the workspace it sits in. Anyone else is refused, and on a claimed
 * repost the refusal names the claim.
 */
export const canEditRepost = async (
  db: DbOrTx,
  editor: RepostEditor,
  repost: RepostForEditCheck,
): Promise<RepostEditVerdict> => {
  const isUnclaimed = repost.claimedAt === null;
  if (isUnclaimed && (await isInHouseWorkspace(db, repost.institutionId))) {
    return mayEditUnclaimedHouseRepost(editor, repost)
      ? { allowed: true }
      : { allowed: false, reason: "forbidden" };
  }

  if (await isActiveOwnerOrStaff(db, repost.institutionId, editor.userId)) {
    return { allowed: true };
  }
  return { allowed: false, reason: isUnclaimed ? "forbidden" : "repost_claimed" };
};
