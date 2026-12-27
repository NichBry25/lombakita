import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-claim-undo");

import type { RepostRow } from "@/server/reposts/repost-fields";

export type TakedownColumns = Pick<
  RepostRow,
  "takenDownAt" | "takenDownKind" | "takenDownByUserId" | "claimedAt" | "claimedByUserId"
>;

/**
 * True when a take_down claim wrote the takedown the row carries. The claim stamps the takedown and
 * the claim columns with the same time and the claimant, which no staff or poster takedown does.
 */
export const isTakenDownByClaim = (repost: TakedownColumns): boolean => {
  const { takenDownAt, claimedAt, takenDownByUserId, claimedByUserId } = repost;
  if (takenDownAt === null || claimedAt === null) return false;
  if (repost.takenDownKind !== "organizer_request") return false;
  if (takenDownByUserId === null || takenDownByUserId !== claimedByUserId) return false;
  return takenDownAt.getTime() === claimedAt.getTime();
};

const CLAIM_TAKEDOWN_UNDO_DAYS = 30;
export const CLAIM_TAKEDOWN_UNDO_WINDOW_MS = CLAIM_TAKEDOWN_UNDO_DAYS * 24 * 60 * 60 * 1000;

/** True while a takedown by a take_down claim can still be undone. From then on it is final. */
export const canStillUndoClaimTakedown = (repost: TakedownColumns, now: Date): boolean => {
  if (repost.takenDownAt === null || !isTakenDownByClaim(repost)) return false;
  return now.getTime() - repost.takenDownAt.getTime() < CLAIM_TAKEDOWN_UNDO_WINDOW_MS;
};
