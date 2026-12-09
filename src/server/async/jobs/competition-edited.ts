import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/competition-edited");

import { and, eq, ne } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  users,
} from "@/server/db/schema";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type CompetitionEditedPayload } from "@/server/async/contracts";
import { sendCompetitionEditedEmail } from "@/server/notifications/notification-email";
import {
  buildCabangEditNoticeBody,
  summarizeChangeCategories,
} from "@/server/notifications/competition-change-summary";
import { hasInboxNoticeSince } from "@/server/notifications/inbox-duplicate-check";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { repostCategoryCountSql } from "@/server/reposts/repost-public-sql";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type CompetitionEditedJob = Job<
  CompetitionEditedPayload,
  void,
  typeof ASYNC_JOB_NAMES.competitionEdited
>;

// Fan-out worker for one cabang's batch of edits. Re-derives every non-cancelled registration
// of that cabang AT JOB-RUN TIME (never a stale enqueue-site list) and notifies each participant.
// Dual-channel (DEC-0076): in-app notification row written first (isolated/swallowed), then Resend
// email. Both delivery paths are isolated: a failure in either never blocks the other and the
// worker never rethrows. A run that repeats skips every recipient that already holds the notice,
// so it never repeats a sent row. The copy names broad change categories (schedule / fees / rules /
// etc), never the old/new field values — the listing page is the source of truth.
export const processCompetitionEditedJob = async (job: CompetitionEditedJob): Promise<void> => {
  const { competitionId, categoryId, changedFields, epoch } = job.data;

  if (typeof categoryId !== "string" || categoryId === "") {
    logger.warn("notification.failed", {
      event: "competition.edited",
      reason: "category_missing",
      jobId: job.id,
      competitionId,
    });
    return;
  }

  const db = getDb();

  const [facts] = await db
    .select({
      title: competitions.title,
      cabangTitle: competitionCategories.title,
      cabangCount: repostCategoryCountSql,
    })
    .from(competitions)
    .innerJoin(competitionCategories, eq(competitionCategories.competitionId, competitions.id))
    .where(and(eq(competitions.id, competitionId), eq(competitionCategories.id, categoryId)))
    .limit(1);

  if (!facts) {
    logger.warn("notification.failed", {
      event: "competition.edited",
      reason: "competition_category_not_found",
      jobId: job.id,
      competitionId,
      categoryId,
    });
    return;
  }

  const recipients = await db
    .select({ userId: competitionRegistrations.studentId, email: users.email })
    .from(competitionRegistrations)
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(competitionRegistrations.categoryId, categoryId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  if (recipients.length === 0) {
    logger.warn("notification.skipped", {
      event: "competition.edited",
      reason: "no_active_recipients",
      jobId: job.id,
      competitionId,
    });
    return;
  }

  const categories = summarizeChangeCategories(changedFields ?? []);
  const title = "Kompetisi diperbarui";
  const body = buildCabangEditNoticeBody({
    competitionTitle: facts.title,
    cabangTitle: facts.cabangCount >= 2 ? facts.cabangTitle : null,
    changedFields: changedFields ?? [],
  });
  const since = new Date(epoch);

  for (const recipient of recipients) {
    const alreadyNotified = await hasInboxNoticeSince(db, {
      userId: recipient.userId,
      type: NOTIFICATION_TYPES.competitionEdited,
      title,
      body,
      since,
    });
    if (alreadyNotified) continue;

    // In-app notification row written FIRST (isolated/swallowed), so it lands regardless of the
    // email outcome.
    await writeInboxNotificationSafely(
      db,
      { userId: recipient.userId, type: NOTIFICATION_TYPES.competitionEdited, title, body },
      { event: "competition.edited", jobId: job.id ?? undefined },
    );

    // Email dispatch — fire-and-forget, warn on failure (no rethrow).
    try {
      await sendCompetitionEditedEmail({
        toEmail: recipient.email,
        recipientId: recipient.userId,
        competitionTitle: facts.title,
        changeCategories: categories,
      });
    } catch (error) {
      logger.warn("notification.failed", {
        event: "competition.edited",
        jobId: job.id,
        recipientId: recipient.userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};
