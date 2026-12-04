import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-notice-enqueue");

import { logger } from "@/lib/logger";
import { enqueueRepostNotice } from "@/server/async/enqueue";
import type { RepostNoticeKind } from "@/server/async/contracts";
import type { ClaimApprovalOutcome } from "@/server/reposts/repost-claim-approval";
import type { RepostRow } from "@/server/reposts/repost-fields";

// The notices of a takedown and of a claim. Each function is called after the commit of the decision
// it tells about and never throws, so a failed enqueue never undoes the decision. A notice carries
// ids, the kind and the staff note of a refusal, and nothing a requester or a claimant wrote.

type ClaimAction = "move" | "take_down";

type NoticeRequest = {
  recipientUserId: string;
  competitionId: string;
  kind: RepostNoticeKind;
  note?: string;
};

/** The poster of a manual repost. A staff repost has none, and neither has one whose account is gone. */
export const posterOf = (repost: Pick<RepostRow, "channel" | "createdByUserId">): string | null =>
  repost.channel === "manual_repost" ? repost.createdByUserId : null;

const enqueueNoticeSafely = async (request: NoticeRequest): Promise<void> => {
  try {
    await enqueueRepostNotice({ ...request, epoch: Date.now() });
  } catch (error) {
    logger.warn("repost.notice_enqueue_failed", {
      competitionId: request.competitionId,
      kind: request.kind,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

const enqueuePosterNotice = async (
  posterUserId: string | null,
  competitionId: string,
  kind: "poster_taken_down" | "poster_takedown_final" | "poster_claimed",
): Promise<void> => {
  if (posterUserId === null) return;
  await enqueueNoticeSafely({ recipientUserId: posterUserId, competitionId, kind });
};

export type TakedownNoticeKind = "poster_taken_down" | "poster_takedown_final";

/** A staff takedown or a decided takedown request. The poster reads the stored reason when the job runs. */
export const enqueueTakedownNotice = (
  competitionId: string,
  posterUserId: string | null,
  kind: TakedownNoticeKind = "poster_taken_down",
): Promise<void> => enqueuePosterNotice(posterUserId, competitionId, kind);

export type ClaimApprovalNoticeFacts = {
  competitionId: string;
  outcome: ClaimApprovalOutcome | "pending";
  claimantUserId: string;
  claimAction: ClaimAction;
  posterUserId: string | null;
};

const claimantKindOf = (
  outcome: ClaimApprovalNoticeFacts["outcome"],
  claimAction: ClaimAction,
): RepostNoticeKind | null => {
  if (outcome === "disputed") return "claimant_disputed";
  if (outcome === "pending") return null;
  return claimAction === "move" ? "claimant_approved_move" : "claimant_approved_take_down";
};

/** A claim filed or approved. A claimant who is also the poster is told once, as the claimant. */
export const enqueueClaimApprovalNotices = async (
  facts: ClaimApprovalNoticeFacts,
): Promise<void> => {
  const { competitionId, outcome, claimantUserId, claimAction, posterUserId } = facts;
  const claimantKind = claimantKindOf(outcome, claimAction);
  if (claimantKind === null) return;
  await enqueueNoticeSafely({ recipientUserId: claimantUserId, competitionId, kind: claimantKind });

  const posterIsTold =
    (outcome === "moved" || outcome === "taken_down") && posterUserId !== claimantUserId;
  if (!posterIsTold) return;
  const posterKind = outcome === "moved" ? "poster_claimed" : "poster_taken_down";
  await enqueuePosterNotice(posterUserId, competitionId, posterKind);
};

/** A claim staff refused, by a refusal or by keeping the first claim. Blank staff notes are not sent. */
export const enqueueClaimRefusedNotice = async (facts: {
  competitionId: string;
  claimantUserId: string;
  note: string | null;
}): Promise<void> => {
  const note = facts.note?.trim();
  await enqueueNoticeSafely({
    recipientUserId: facts.claimantUserId,
    competitionId: facts.competitionId,
    kind: "claimant_refused",
    ...(note ? { note } : {}),
  });
};

/** An overturn. The poster is not told, because the first claim already told them. */
export const enqueueClaimOverturnNotices = async (facts: {
  competitionId: string;
  overturnedClaimantUserId: string;
  disputedClaimantUserId: string;
  disputedClaimAction: ClaimAction;
}): Promise<void> => {
  await enqueueNoticeSafely({
    recipientUserId: facts.overturnedClaimantUserId,
    competitionId: facts.competitionId,
    kind: "claimant_overturned",
  });
  await enqueueNoticeSafely({
    recipientUserId: facts.disputedClaimantUserId,
    competitionId: facts.competitionId,
    kind:
      facts.disputedClaimAction === "move"
        ? "claimant_approved_move"
        : "claimant_approved_take_down",
  });
};
