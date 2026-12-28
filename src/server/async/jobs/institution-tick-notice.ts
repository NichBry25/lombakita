import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/institution-tick-notice");

import { and, asc, eq, sql } from "drizzle-orm";
import type { Job } from "bullmq";
import { absoluteSiteUrl } from "@/config/site-url";
import { formatWib } from "@/lib/dates/date-format";
import { asSentence } from "@/lib/finance/payment-display";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { INSTITUTION_NOTICE_WORDS } from "@/lib/language/words/institution-notice-words";
import { logger } from "@/lib/logger";
import {
  ASYNC_JOB_NAMES,
  type InstitutionTickNoticeKind,
  type InstitutionTickNoticePayload,
} from "@/server/async/contracts";
import { getDb } from "@/server/db/client";
import { institutionMemberships, institutions, users } from "@/server/db/schema";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { sendInstitutionTickNoticeEmail } from "@/server/notifications/notification-email";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type InstitutionTickNoticeJob = Job<
  InstitutionTickNoticePayload,
  void,
  typeof ASYNC_JOB_NAMES.institutionTickNotice
>;

type NoticeWords = { title: string; body: string };

type NoticeFillers = {
  name: string;
  dueAt: string | undefined;
  reason: string | undefined;
  institutionSlug: string;
};

const dateOf = (dueAt: string | undefined, language: AppLanguage): string =>
  dueAt === undefined ? "" : formatWib(dueAt, "longDate", language);

const turnedDownWordsOf = (reason: string | undefined, language: AppLanguage): NoticeWords => {
  const words = wordsIn(INSTITUTION_NOTICE_WORDS, language).checkmark.turnedDown;

  return {
    title: words.title,
    body: reason ? words.bodyWithNote(asSentence(reason)) : words.bodyWithoutNote,
  };
};

// One wording of a notice serves both channels. A staff reason is free text, so it goes through
// asSentence before the next sentence.
export const noticeWordsOf = (
  kind: InstitutionTickNoticeKind,
  fillers: NoticeFillers,
  language: AppLanguage,
): NoticeWords => {
  const { name, dueAt, reason, institutionSlug } = fillers;
  const words = wordsIn(INSTITUTION_NOTICE_WORDS, language).checkmark;
  const staffReason = asSentence(reason ?? "");
  const date = dateOf(dueAt, language);

  switch (kind) {
    case "tick_granted":
      return { title: words.granted.title, body: words.granted.body(name) };
    case "tick_request_turned_down":
      return turnedDownWordsOf(reason, language);
    case "tick_revoked":
      return { title: words.revoked.title, body: words.revoked.bodyWithReason(staffReason) };
    case "tick_removed_name_proof":
      return { title: words.revoked.title, body: words.revoked.bodyWithoutNameProof(name) };
    case "name_checked":
      return { title: words.nameChecked.title, body: words.nameChecked.body(name) };
    case "name_proof_requested":
      return {
        title: words.nameProofRequested.title,
        body: words.nameProofRequested.body({ name, date, staffNote: staffReason }),
      };
    case "name_proof_reminder":
      return {
        title: words.nameProofReminder.title,
        body: words.nameProofReminder.body({ name, date }),
      };
    case "renamed_by_staff": {
      const publicPath = addressInLanguage(language, `/institution/${institutionSlug}`);
      const address = absoluteSiteUrl(publicPath);
      return {
        title: words.renamedByStaff.title,
        body: words.renamedByStaff.body({ name, address, reason: staffReason }),
      };
    }
  }
};

const readWorkspace = async (payload: InstitutionTickNoticePayload) => {
  const [workspace] = await getDb()
    .select({
      displayName: institutions.displayName,
      slug: institutions.slug,
      verificationStatus: institutions.verificationStatus,
      tickPath: institutions.tickPath,
      dueDateEqualsPayload: sql<
        boolean | null
      >`${institutions.nameProofDueAt} = ${payload.dueAt ?? null}::timestamptz`,
    })
    .from(institutions)
    .where(eq(institutions.id, payload.institutionId))
    .limit(1);
  return workspace ?? null;
};

const readActiveOwners = async (institutionId: string) => {
  const rows = await getDb()
    .select({ id: users.id, email: users.email })
    .from(institutionMemberships)
    .innerJoin(users, eq(users.id, institutionMemberships.userId))
    .where(
      and(
        eq(institutionMemberships.institutionId, institutionId),
        eq(institutionMemberships.membershipRole, "institution_owner"),
        eq(institutionMemberships.status, "active"),
      ),
    )
    .orderBy(asc(institutionMemberships.createdAt));
  const recipientLanguage: AppLanguage = "id";
  return rows.map((row) => ({ ...row, language: recipientLanguage }));
};

type ActiveOwner = Awaited<ReturnType<typeof readActiveOwners>>[number];

const logSkipped = (
  job: InstitutionTickNoticeJob,
  reason: "institution_not_found" | "no_active_owner" | "name_proof_ended",
): void => {
  logger.warn("institution_tick.notice_skipped", {
    jobId: job.id,
    institutionId: job.data.institutionId,
    reason,
  });
};

// The inbox rows are written once. The job's data records that they were, so a retry after a
// failed email writes no row again.
const writeInboxRowsOnce = async (
  job: InstitutionTickNoticeJob,
  owners: ActiveOwner[],
  wordNotice: (language: AppLanguage) => NoticeWords,
): Promise<void> => {
  if (job.data.inboxWritten === true) return;

  for (const owner of owners) {
    const words = wordNotice(owner.language);
    await writeInboxNotificationSafely(
      getDb(),
      {
        userId: owner.id,
        type: NOTIFICATION_TYPES.institutionTickNotice,
        title: words.title,
        body: words.body,
      },
      { event: "institution.tick.notice", jobId: job.id ?? undefined },
    );
  }
  await job.updateData({ ...job.data, inboxWritten: true });
};

// Tells every active owner of a workspace about a staff decision, or about the clock of a name
// proof: the inbox row first for every owner, then the emails. A reminder is dropped when its proof
// ended after the sweep queued it.
export const processInstitutionTickNoticeJob = async (
  job: InstitutionTickNoticeJob,
): Promise<void> => {
  const { institutionId, kind, reason, dueAt } = job.data;

  const workspace = await readWorkspace(job.data);
  if (!workspace) {
    logSkipped(job, "institution_not_found");
    return;
  }

  if (kind === "name_proof_reminder") {
    const proofStillRuns =
      workspace.verificationStatus === "verified" &&
      workspace.tickPath === "domain" &&
      workspace.dueDateEqualsPayload === true;
    if (!proofStillRuns) {
      logSkipped(job, "name_proof_ended");
      return;
    }
  }

  const owners = await readActiveOwners(institutionId);
  if (owners.length === 0) {
    logSkipped(job, "no_active_owner");
    return;
  }

  const fillers = {
    name: workspace.displayName,
    dueAt,
    reason,
    institutionSlug: workspace.slug,
  };
  const wordNotice = (language: AppLanguage) => noticeWordsOf(kind, fillers, language);

  await writeInboxRowsOnce(job, owners, wordNotice);

  for (const owner of owners) {
    const { title, body } = wordNotice(owner.language);
    try {
      await sendInstitutionTickNoticeEmail({
        toEmail: owner.email,
        recipientId: owner.id,
        title,
        body,
        institutionSlug: workspace.slug,
        language: owner.language,
      });
    } catch (error) {
      logger.error("notification.failed", {
        event: "institution.tick.notice",
        jobId: job.id,
        recipientId: owner.id,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
};
