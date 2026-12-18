import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/repost-notice");

import { eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb } from "@/server/db/client";
import { competitions, users } from "@/server/db/schema";
import { asSentence } from "@/lib/finance/payment-display";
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
  title: string;
  bodyOf: (facts: NoticeFacts) => string;
};

const TAKEN_DOWN_TITLE = "Repost Anda sudah diturunkan";
const CLAIM_APPROVED_TITLE = "Klaim lomba Anda disetujui";

const WORDING_BY_KIND: Record<RepostNoticeKind, NoticeWording> = {
  poster_taken_down: {
    audience: "poster",
    title: TAKEN_DOWN_TITLE,
    bodyOf: ({ competitionTitle, takenDownReason }) =>
      `${competitionTitle} tidak lagi tampil di Lombakita. Alasan: ${asSentence(takenDownReason ?? "")}`,
  },
  poster_takedown_final: {
    audience: "poster",
    title: "Penurunan repost Anda sekarang final",
    bodyOf: ({ competitionTitle, takenDownReason }) =>
      `${competitionTitle} sudah diturunkan sebelumnya. Penyelenggaranya meminta info ini diturunkan, jadi repost ini tidak bisa dipulihkan. Alasan: ${asSentence(takenDownReason ?? "")}`,
  },
  poster_claimed: {
    audience: "poster",
    title: "Repost Anda sudah diambil alih penyelenggara",
    bodyOf: ({ competitionTitle }) =>
      `${competitionTitle} sekarang dikelola penyelenggaranya. Anda tidak bisa mengubahnya lagi.`,
  },
  claimant_approved_move: {
    audience: "claimant",
    title: CLAIM_APPROVED_TITLE,
    bodyOf: ({ competitionTitle }) => `${competitionTitle} sekarang ada di institusi Anda.`,
  },
  claimant_approved_take_down: {
    audience: "claimant",
    title: CLAIM_APPROVED_TITLE,
    bodyOf: ({ competitionTitle }) => `${competitionTitle} sudah diturunkan dari Lombakita.`,
  },
  claimant_refused: {
    audience: "claimant",
    title: "Klaim lomba Anda ditolak",
    bodyOf: ({ competitionTitle, note }) => {
      const refusal = `Staf menolak klaim atas ${competitionTitle}.`;
      return note === undefined ? refusal : `${refusal} Catatan staf: ${asSentence(note)}`;
    },
  },
  claimant_disputed: {
    audience: "claimant",
    title: "Klaim lomba Anda sedang diperiksa",
    bodyOf: ({ competitionTitle }) =>
      `${competitionTitle} juga diklaim pihak lain. Staf akan memeriksa klaim Anda.`,
  },
  claimant_overturned: {
    audience: "claimant",
    title: "Klaim lomba Anda dibatalkan",
    bodyOf: ({ competitionTitle }) => `Staf memutuskan ${competitionTitle} milik pihak lain.`,
  },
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

  const wording = WORDING_BY_KIND[kind];
  const body = wording.bodyOf({
    competitionTitle: competition.title,
    takenDownReason: competition.takenDownReason,
    note,
  });

  // Dual-channel (DEC-0076): in-app row written FIRST, isolated and swallowed. The email block keeps
  // its rethrow-for-retry semantics so the row lands regardless of email outcome.
  await writeInboxNotificationSafely(
    db,
    {
      userId: recipientUserId,
      type: NOTIFICATION_TYPES.repostNotice,
      title: wording.title,
      body,
    },
    { event: "repost.notice", jobId: job.id ?? undefined },
  );

  try {
    await sendRepostNoticeEmail({
      toEmail: user.email,
      recipientId: recipientUserId,
      title: wording.title,
      body,
      audience: wording.audience,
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
