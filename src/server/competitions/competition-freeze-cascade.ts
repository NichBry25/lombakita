import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-freeze-cascade");

import { and, eq, isNull } from "drizzle-orm";
import type { Database } from "@/server/db/client";
import { competitions } from "@/server/db/schema";
import { COMPETITION_FROZEN_EVENT } from "@/server/competitions/competition-report-core";
import { isLiveCompetitionOfInstitution } from "@/server/institution-members/live-place";
import {
  recordOperatorAuditEntry,
  type ResolvedPlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import type { CompetitionFreezeNoticePayload } from "@/server/async/contracts";
import {
  enqueueCompetitionFreezeNotice,
  enqueueCompetitionSearchSync,
} from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { logger } from "@/lib/logger";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];

const errorMessageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// Fire-and-forget after the commit, as the sibling staff actions do: an enqueue failure is logged
// and never undoes a freeze or a lift that has already committed.
export const dispatchFreezeEffects = (
  competitionId: string,
  notices: CompetitionFreezeNoticePayload[],
): void => {
  finishAfterResponse(
    enqueueCompetitionSearchSync({ competitionId, action: "upsert" }).catch((error) => {
      logger.error("competition.search-sync.enqueue-failed", {
        competitionId,
        action: "upsert",
        error: errorMessageOf(error),
      });
    }),
  );

  for (const notice of notices) {
    finishAfterResponse(
      enqueueCompetitionFreezeNotice(notice).catch((error) => {
        logger.warn("competition.freeze-notice.enqueue-failed", {
          competitionId,
          kind: notice.kind,
          audience: notice.audience,
          error: errorMessageOf(error),
        });
      }),
    );
  }
};

// The returned rows are the only source of the cascade's audit rows, notices and ids, so a
// competition frozen before it is never reported as frozen by it.
export const freezeLiveCompetitionsOfInstitution = async (
  tx: TransactionClient,
  institutionId: string,
  freeze: { actorUserId: string; note: string; now: Date },
): Promise<Array<{ id: string; title: string }>> => {
  const frozenRows = await tx
    .update(competitions)
    .set({
      frozenAt: freeze.now,
      frozenReason: freeze.note,
      frozenByUserId: freeze.actorUserId,
      updatedAt: freeze.now,
    })
    .where(
      and(
        isLiveCompetitionOfInstitution(institutionId, freeze.now),
        eq(competitions.channel, "hosted"),
        eq(competitions.status, "published"),
        isNull(competitions.cancelledAt),
        isNull(competitions.frozenAt),
      ),
    )
    .returning({ id: competitions.id, title: competitions.title });

  return frozenRows.sort((left, right) => (left.id < right.id ? -1 : 1));
};

export type CascadeFreezeCause =
  | { kind: "fraud_cancellation"; guidelineItem: string; fraudCompetitionId: string }
  | { kind: "institution_suspension" };

const cascadeFreezeMetadataOf = (competitionId: string, cause: CascadeFreezeCause) => {
  if (cause.kind === "institution_suspension") {
    return { competitionId, withInstitutionSuspension: true };
  }
  return {
    competitionId,
    guidelineItem: cause.guidelineItem,
    reportIds: [],
    fraudCompetitionId: cause.fraudCompetitionId,
  };
};

export const recordCascadeFreezes = async (
  tx: TransactionClient,
  actor: ResolvedPlatformOpsActor,
  institutionId: string,
  cascade: { frozenIds: string[]; note: string; cause: CascadeFreezeCause },
): Promise<void> => {
  for (const frozenId of cascade.frozenIds) {
    await recordOperatorAuditEntry(tx, actor, {
      targetInstitutionId: institutionId,
      eventType: COMPETITION_FROZEN_EVENT,
      reason: cascade.note,
      metadata: cascadeFreezeMetadataOf(frozenId, cascade.cause),
    });
  }
};
