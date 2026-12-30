import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/recruiter-verification-approved");

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Job } from "bullmq";
import {
  COMPETITION_STEP_COUNT,
  getCompetitionStepHref,
} from "@/components/institution/competition-steps";
import { hostedCompetitionHasPaidCabangSql } from "@/server/competitions/hosted-cabang-store";
import { getDb, type Database } from "@/server/db/client";
import { competitions, institutionMemberships, institutions, users } from "@/server/db/schema";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { INSTITUTION_NOTICE_WORDS } from "@/lib/language/words/institution-notice-words";
import { logger } from "@/lib/logger";
import {
  ASYNC_JOB_NAMES,
  type RecruiterVerificationApprovedPayload,
} from "@/server/async/contracts";
import { sendRecruiterVerificationApprovedEmail } from "@/server/notifications/notification-email";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";
import { runsInstitutionOfCompetition } from "@/server/host-trust/host-check-drafts";

export type RecruiterVerificationApprovedJob = Job<
  RecruiterVerificationApprovedPayload,
  void,
  typeof ASYNC_JOB_NAMES.recruiterVerificationApproved
>;

type ApprovalNotice = { title: string; body: string; path: string };

const DASHBOARD_PATH = "/recruiter-dashboard";

// The last step of the editor, where a draft is published.
const draftPathOf = (institutionSlug: string, competitionSlug: string): string =>
  getCompetitionStepHref(institutionSlug, competitionSlug, COMPETITION_STEP_COUNT);

const publicPathOf = (institutionSlug: string, competitionSlug: string): string =>
  `/competitions/${encodeURIComponent(institutionSlug)}/${encodeURIComponent(competitionSlug)}`;

const findNewestDraftOf = async (db: Database, userId: string) => {
  const [draft] = await db
    .select({
      title: competitions.title,
      slug: competitions.slug,
      institutionSlug: institutions.slug,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(institutionMemberships, runsInstitutionOfCompetition(userId))
    .where(
      and(
        eq(competitions.createdByUserId, userId),
        eq(competitions.channel, "hosted"),
        eq(competitions.status, "draft"),
        isNull(competitions.deletedAt),
      ),
    )
    .orderBy(desc(competitions.createdAt))
    .limit(1);

  return draft ?? null;
};

const findLiveCompetition = async (db: Database, userId: string, competitionId: string) => {
  const [competition] = await db
    .select({
      title: competitions.title,
      slug: competitions.slug,
      status: competitions.status,
      institutionSlug: institutions.slug,
      hasPaidCabang: sql<boolean>`${hostedCompetitionHasPaidCabangSql(competitions.id)}`,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(institutionMemberships, runsInstitutionOfCompetition(userId))
    .where(and(eq(competitions.id, competitionId), isNull(competitions.deletedAt)))
    .limit(1);

  return competition ?? null;
};

// The staff raise. The newest draft is read when the job runs, so the notice points at what the host
// has at that moment, and only at a draft of an institution the host still runs as owner or staff.
export const buildTrustRaiseNotice = async (
  db: Database,
  userId: string,
  language: AppLanguage,
): Promise<ApprovalNotice> => {
  const words = wordsIn(INSTITUTION_NOTICE_WORDS, language).trustRaised;
  const draft = await findNewestDraftOf(db, userId);
  if (!draft) {
    return { title: words.title, body: words.bodyWithoutDraft, path: DASHBOARD_PATH };
  }
  return {
    title: words.title,
    body: words.bodyWithDraft(draft.title),
    path: draftPathOf(draft.institutionSlug, draft.slug),
  };
};

// A host check approval. The competition is read when the job runs, so the notice says whether the
// approval's publish went through. A draft of an institution the host no longer runs as owner or
// staff is not named.
export const buildHostCheckApprovalNotice = async (
  db: Database,
  userId: string,
  competitionId: string,
  language: AppLanguage,
): Promise<ApprovalNotice> => {
  const words = wordsIn(INSTITUTION_NOTICE_WORDS, language).hostCheckApproved;
  const competition = await findLiveCompetition(db, userId, competitionId);
  if (competition?.status === "published") {
    return {
      title: words.title,
      body: words.publishedBody(competition.title),
      path: publicPathOf(competition.institutionSlug, competition.slug),
    };
  }
  if (competition?.status === "draft") {
    const wordDraftBody = competition.hasPaidCabang ? words.paidDraftBody : words.freeDraftBody;
    return {
      title: words.title,
      body: wordDraftBody(competition.title),
      path: draftPathOf(competition.institutionSlug, competition.slug),
    };
  }
  return { title: words.title, body: words.bodyWithoutCompetition, path: DASHBOARD_PATH };
};

// Tells a host their account may now publish, after the staff raise or a host check approval.
export const processRecruiterVerificationApprovedJob = async (
  job: RecruiterVerificationApprovedJob,
): Promise<void> => {
  const { userId, competitionId } = job.data;

  const db = getDb();

  const [user] = await db
    .select({ email: users.email, language: users.language })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) {
    logger.warn("notification.failed", {
      event: "recruiter.verification.approved",
      reason: "user_not_found",
      jobId: job.id,
      userId,
    });
    return;
  }

  const notice =
    competitionId === undefined
      ? await buildTrustRaiseNotice(db, userId, user.language)
      : await buildHostCheckApprovalNotice(db, userId, competitionId, user.language);

  // Dual-channel (DEC-0076): in-app row written FIRST, isolated and swallowed. The email block keeps
  // its rethrow-for-retry semantics so the row lands regardless of email outcome.
  await writeInboxNotificationSafely(
    db,
    {
      userId,
      type: NOTIFICATION_TYPES.recruiterVerificationApproved,
      title: notice.title,
      body: notice.body,
    },
    { event: "recruiter.verification.approved", jobId: job.id ?? undefined },
  );

  try {
    await sendRecruiterVerificationApprovedEmail({
      toEmail: user.email,
      recipientId: userId,
      ...notice,
      language: user.language,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: "recruiter.verification.approved",
      jobId: job.id,
      recipientId: userId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
