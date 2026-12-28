import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/host-trust-removed");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { asSentence } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { INSTITUTION_NOTICE_WORDS } from "@/lib/language/words/institution-notice-words";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type HostTrustRemovedPayload } from "@/server/async/contracts";
import { sendHostTrustRemovedEmail } from "@/server/notifications/notification-email";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type HostTrustRemovedJob = Job<
  HostTrustRemovedPayload,
  void,
  typeof ASYNC_JOB_NAMES.hostTrustRemoved
>;

// A reason is free staff text, so one without a closing full stop gets one before the next sentence.
export const wordTrustRemovedNotice = (reason: string, language: AppLanguage) => {
  const words = wordsIn(INSTITUTION_NOTICE_WORDS, language).trustRemoved;
  return { title: words.title, body: words.body(asSentence(reason)) };
};

// Tells a host that staff removed their trust. The reason comes from the payload, and only the
// recipient's address is looked up.
export const processHostTrustRemovedJob = async (job: HostTrustRemovedJob): Promise<void> => {
  const { userId, reason } = job.data;

  const db = getDb();

  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) {
    logger.warn("notification.failed", {
      event: "host.trust.removed",
      reason: "user_not_found",
      jobId: job.id,
      userId,
    });
    return;
  }

  const recipientLanguage: AppLanguage = "id";
  const { title, body } = wordTrustRemovedNotice(reason, recipientLanguage);

  // Dual-channel (DEC-0076): in-app row written FIRST, isolated and swallowed. The email block keeps
  // its rethrow-for-retry semantics so the row lands regardless of email outcome.
  await writeInboxNotificationSafely(
    db,
    { userId, type: NOTIFICATION_TYPES.hostTrustRemoved, title, body },
    { event: "host.trust.removed", jobId: job.id ?? undefined },
  );

  try {
    await sendHostTrustRemovedEmail({
      toEmail: user.email,
      recipientId: userId,
      title,
      body,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: "host.trust.removed",
      jobId: job.id,
      recipientId: userId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
