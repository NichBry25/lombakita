import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/repost-notice");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { competitions, users } from "@/server/db/schema";
import { asSentence } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { INSTITUTION_NOTICE_WORDS } from "@/lib/language/words/institution-notice-words";
import { logger } from "@/lib/logger";
import {
  ASYNC_JOB_NAMES,
  type RepostNoticeKind,
  type RepostNoticePayload,
} from "@/server/async/contracts";
import { sendRepostNoticeEmail } from "@/server/notifications/notification-email";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type RepostNoticeJob = Job<RepostNoticePayload, void, typeof ASYNC_JOB_NAMES.repostNotice>;

type NoticeFacts = {
  competitionTitle: string;
  takenDownReason: string | null;
  note: string | undefined;
};

type NoticeWording = {
  audience: "poster" | "claimant";
  titleIn: (language: AppLanguage) => string;
  bodyIn: (facts: NoticeFacts, language: AppLanguage) => string;
};

const repostWordsIn = (language: AppLanguage) => wordsIn(INSTITUTION_NOTICE_WORDS, language).repost;

const WORDING_BY_KIND: Record<RepostNoticeKind, NoticeWording> = {
  poster_taken_down: {
    audience: "poster",
    titleIn: (language) => repostWordsIn(language).takenDown.title,
    bodyIn: ({ competitionTitle, takenDownReason }, language) =>
      repostWordsIn(language).takenDown.body(competitionTitle, asSentence(takenDownReason ?? "")),
  },
  poster_takedown_final: {
    audience: "poster",
    titleIn: (language) => repostWordsIn(language).takedownFinal.title,
    bodyIn: ({ competitionTitle, takenDownReason }, language) =>
      repostWordsIn(language).takedownFinal.body(
        competitionTitle,
        asSentence(takenDownReason ?? ""),
      ),
  },
  poster_claimed: {
    audience: "poster",
    titleIn: (language) => repostWordsIn(language).takenOver.title,
    bodyIn: ({ competitionTitle }, language) =>
      repostWordsIn(language).takenOver.body(competitionTitle),
  },
  claimant_approved_move: {
    audience: "claimant",
    titleIn: (language) => repostWordsIn(language).claimApprovedTitle,
    bodyIn: ({ competitionTitle }, language) =>
      repostWordsIn(language).claimApprovedMoved(competitionTitle),
  },
  claimant_approved_take_down: {
    audience: "claimant",
    titleIn: (language) => repostWordsIn(language).claimApprovedTitle,
    bodyIn: ({ competitionTitle }, language) =>
      repostWordsIn(language).claimApprovedTakenDown(competitionTitle),
  },
  claimant_refused: {
    audience: "claimant",
    titleIn: (language) => repostWordsIn(language).claimRefused.title,
    bodyIn: ({ competitionTitle, note }, language) => {
      const words = repostWordsIn(language).claimRefused;
      const refusal = words.body(competitionTitle);
      return note === undefined ? refusal : `${refusal} ${words.noteSentence(asSentence(note))}`;
    },
  },
  claimant_disputed: {
    audience: "claimant",
    titleIn: (language) => repostWordsIn(language).claimDisputed.title,
    bodyIn: ({ competitionTitle }, language) =>
      repostWordsIn(language).claimDisputed.body(competitionTitle),
  },
  claimant_overturned: {
    audience: "claimant",
    titleIn: (language) => repostWordsIn(language).claimOverturned.title,
    bodyIn: ({ competitionTitle }, language) =>
      repostWordsIn(language).claimOverturned.body(competitionTitle),
  },
};

export const wordRepostNotice = (
  kind: RepostNoticeKind,
  facts: NoticeFacts,
  language: AppLanguage,
) => {
  const wording = WORDING_BY_KIND[kind];
  return {
    audience: wording.audience,
    title: wording.titleIn(language),
    body: wording.bodyIn(facts, language),
  };
};

const logNoticeNotSent = (job: RepostNoticeJob, reason: string): void => {
  logger.warn("notification.failed", {
    event: "repost.notice",
    reason,
    jobId: job.id,
    userId: job.data.recipientUserId,
    competitionId: job.data.competitionId,
  });
};

// Tells the poster of a manual repost or a claimant of a takedown or a claim decision. Only the
// recipient's address and the competition's title and takedown reason are looked up. The payload
// holds no requester text and no claimant name, so a notice cannot carry one.
export const processRepostNoticeJob = async (job: RepostNoticeJob): Promise<void> => {
  const { recipientUserId, competitionId, kind, note } = job.data;

  const db = getDb();

  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, recipientUserId))
    .limit(1);

  if (!user) {
    logNoticeNotSent(job, "user_not_found");
    return;
  }

  const [competition] = await db
    .select({ title: competitions.title, takenDownReason: competitions.takenDownReason })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);

  if (!competition) {
    logNoticeNotSent(job, "competition_not_found");
    return;
  }

  // A restore after the enqueue leaves no reason to quote, and the notice would then say a repost
  // is down when it is live.
  const isTakedownNotice = kind === "poster_taken_down" || kind === "poster_takedown_final";
  if (isTakedownNotice && competition.takenDownReason === null) {
    logNoticeNotSent(job, "competition_not_taken_down");
    return;
  }

  const recipientLanguage: AppLanguage = "id";
  const facts = {
    competitionTitle: competition.title,
    takenDownReason: competition.takenDownReason,
    note,
  };
  const { audience, title, body } = wordRepostNotice(kind, facts, recipientLanguage);

  // Dual-channel (DEC-0076): in-app row written FIRST, isolated and swallowed. The email block keeps
  // its rethrow-for-retry semantics so the row lands regardless of email outcome.
  await writeInboxNotificationSafely(
    db,
    {
      userId: recipientUserId,
      type: NOTIFICATION_TYPES.repostNotice,
      title,
      body,
    },
    { event: "repost.notice", jobId: job.id ?? undefined },
  );

  try {
    await sendRepostNoticeEmail({
      toEmail: user.email,
      recipientId: recipientUserId,
      title,
      body,
      audience,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: "repost.notice",
      jobId: job.id,
      recipientId: recipientUserId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
