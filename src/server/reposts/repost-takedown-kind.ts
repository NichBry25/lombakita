import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-takedown-kind");

import { and, eq } from "drizzle-orm";
import { repostTakedownRequests } from "@/server/db/schema";
import type { RepostRow } from "@/server/reposts/repost-fields";
import type { StaffMutation, TransactionClient } from "@/server/reposts/repost-staff-mutation";

export type StaffTakedownPlan = { kind: "staff"; releaseLinks: boolean };

/** True while the organiser's own whole-listing takedown request waits on the repost. */
export const hasOpenWholeListingRequest = async (
  tx: TransactionClient,
  competitionId: string,
): Promise<boolean> => {
  const [openRequest] = await tx
    .select({ id: repostTakedownRequests.id })
    .from(repostTakedownRequests)
    .where(
      and(
        eq(repostTakedownRequests.competitionId, competitionId),
        eq(repostTakedownRequests.status, "open"),
        eq(repostTakedownRequests.scope, "whole_listing"),
      ),
    )
    .limit(1);
  return openRequest !== undefined;
};

/**
 * How a staff takedown is written, for every staff takedown path. The takedown is always the
 * staff's own, so it stays restorable and leaves every open request to staff. An open organiser
 * request or a claim keeps the links held, and any other repost frees its links in the same write.
 * The open request is read under the row lock of the repost, but filing a request takes no such
 * lock, so a request filed in the same moment can still land after the read.
 */
export const planStaffTakedown = async (
  tx: TransactionClient,
  repost: Pick<RepostRow, "id" | "claimedAt">,
): Promise<StaffTakedownPlan> => {
  if (await hasOpenWholeListingRequest(tx, repost.id)) {
    return { kind: "staff", releaseLinks: false };
  }
  if (repost.claimedAt !== null) return { kind: "staff", releaseLinks: false };
  return { kind: "staff", releaseLinks: true };
};

/** Marks every request that waits on the repost as done by the acting staff member. */
export const closeEveryOpenRequestOfRepost = async (
  { tx, repost, actor }: StaffMutation,
  now: Date,
): Promise<void> => {
  await tx
    .update(repostTakedownRequests)
    .set({ status: "done", decidedByUserId: actor.userId, decidedAt: now })
    .where(
      and(
        eq(repostTakedownRequests.competitionId, repost.id),
        eq(repostTakedownRequests.status, "open"),
      ),
    );
};
