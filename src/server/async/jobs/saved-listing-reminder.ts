import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/saved-listing-reminder");

import { and, asc, eq } from "drizzle-orm";
import type { Job } from "bullmq";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import { competitionCategories, competitions, institutions, users } from "@/server/db/schema";
import { formatWib } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import {
  ASYNC_JOB_NAMES,
  type SavedListingDeadlineKind,
  type SavedListingReminderKind,
  type SavedListingReminderPayload,
} from "@/server/async/contracts";
import { sendSavedListingReminderEmail } from "@/server/notifications/notification-email";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type SavedListingReminderJob = Job<
  SavedListingReminderPayload,
  void,
  typeof ASYNC_JOB_NAMES.savedListingReminder
>;

type CabangClose = {
  title: string;
  closeAt: Date | null;
  hasTime: boolean | null;
  cancelled: boolean;
};

type ListingFacts = {
  title: string;
  slug: string;
  institutionSlug: string;
  isHosted: boolean;
};

export const reminderTitleOf = (
  deadlineKind: SavedListingDeadlineKind,
  reminderKind: SavedListingReminderKind,
  listingTitle: string,
  language: AppLanguage,
): string => {
  const { titles } = wordsIn(COMPETITION_NOTICE_WORDS, language).savedReminder;
  return titles[deadlineKind][reminderKind](listingTitle);
};

export const reminderBodyOf = (input: {
  listing: ListingFacts;
  deadlineKind: SavedListingDeadlineKind;
  closeAt: Date;
  cabangCloses: CabangClose[];
  language: AppLanguage;
}): string => {
  const { listing, deadlineKind, closeAt, cabangCloses, language } = input;
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).savedReminder;
  const cabangAtClose = cabangCloses.filter(
    (cabang) => !cabang.cancelled && cabang.closeAt?.getTime() === closeAt.getTime(),
  );
  const isHostedWithNoCabang = listing.isHosted && cabangCloses.length === 0;
  const showsTime = isHostedWithNoCabang || cabangAtClose.some((cabang) => cabang.hasTime === true);

  const format = showsTime ? "longDateTime" : "longDate";
  const closeDate = formatWib(closeAt, format, language);
  const lines = [words.closesLine(closeDate)];

  if (cabangCloses.length >= 2 && cabangAtClose.length > 0) {
    const titles = cabangAtClose.map((cabang) => cabang.title);
    lines.push(words.branchLine(titles));
  }

  if (!listing.isHosted && deadlineKind === "registration_close") {
    lines.push(words.organizerLinkLine);
  }

  return lines.join("\n");
};

const logReminderNotSent = (job: SavedListingReminderJob, reason: string): void => {
  logger.warn("notification.failed", {
    event: "saved.listing.reminder",
    reason,
    jobId: job.id,
    userId: job.data.userId,
    competitionId: job.data.competitionId,
  });
};

const readListingFacts = async (
  db: Database,
  competitionId: string,
): Promise<ListingFacts | null> => {
  const [row] = await db
    .select({
      title: competitions.title,
      slug: competitions.slug,
      channel: competitions.channel,
      institutionSlug: institutions.slug,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(and(eq(competitions.id, competitionId), buildPublicVisibilityCondition()))
    .limit(1);

  if (!row) return null;
  return {
    title: row.title,
    slug: row.slug,
    institutionSlug: row.institutionSlug,
    isHosted: row.channel === "hosted",
  };
};

// The cabang of the listing in position order, with the close of the kind the reminder is for.
const readCabangCloses = async (
  db: Database,
  competitionId: string,
  deadlineKind: SavedListingDeadlineKind,
): Promise<CabangClose[]> => {
  const rows = await db
    .select({
      title: competitionCategories.title,
      registrationEndAt: competitionCategories.registrationEndAt,
      registrationEndHasTime: competitionCategories.registrationEndHasTime,
      submissionDeadlineAt: competitionCategories.submissionDeadlineAt,
      submissionDeadlineHasTime: competitionCategories.submissionDeadlineHasTime,
      cancelledAt: competitionCategories.cancelledAt,
    })
    .from(competitionCategories)
    .where(eq(competitionCategories.competitionId, competitionId))
    .orderBy(asc(competitionCategories.position));

  return rows.map((row) =>
    deadlineKind === "registration_close"
      ? {
          title: row.title,
          closeAt: row.registrationEndAt,
          hasTime: row.registrationEndHasTime,
          cancelled: row.cancelledAt !== null,
        }
      : {
          title: row.title,
          closeAt: row.submissionDeadlineAt,
          hasTime: row.submissionDeadlineHasTime,
          cancelled: row.cancelledAt !== null,
        },
  );
};

const hostedCloseHasNoOpenCabang = (
  listing: ListingFacts,
  closeAt: Date,
  cabangCloses: CabangClose[],
): boolean => {
  if (!listing.isHosted || cabangCloses.length === 0) return false;
  return !cabangCloses.some(
    (cabang) => !cabang.cancelled && cabang.closeAt?.getTime() === closeAt.getTime(),
  );
};

// Tells an account that a close of a listing it saved is near. The title of the listing and the cabang
// that close at the time are read when the job runs, so a title edited after the sweep is the one told.
// A listing taken down, unpublished, deleted or in a suspended workspace since the sweep is not told.
// A hosted listing whose cabang at the close were all cancelled since the sweep is not told.
export const processSavedListingReminderJob = async (
  job: SavedListingReminderJob,
): Promise<void> => {
  const { userId, competitionId, deadlineKind, reminderKind } = job.data;
  const closeAt = new Date(job.data.closeAt);

  const db = getDb();

  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) {
    logReminderNotSent(job, "user_not_found");
    return;
  }

  const listing = await readListingFacts(db, competitionId);

  if (!listing) {
    logReminderNotSent(job, "competition_not_visible");
    return;
  }

  const cabangCloses = await readCabangCloses(db, competitionId, deadlineKind);

  if (hostedCloseHasNoOpenCabang(listing, closeAt, cabangCloses)) {
    logReminderNotSent(job, "no_open_cabang_at_close");
    return;
  }

  const recipientLanguage: AppLanguage = "id";
  const title = reminderTitleOf(deadlineKind, reminderKind, listing.title, recipientLanguage);
  const body = reminderBodyOf({
    listing,
    deadlineKind,
    closeAt,
    cabangCloses,
    language: recipientLanguage,
  });

  // Dual-channel (DEC-0076): in-app row written FIRST, isolated and swallowed. The email block keeps
  // its rethrow-for-retry semantics so the row lands regardless of email outcome.
  await writeInboxNotificationSafely(
    db,
    { userId, type: NOTIFICATION_TYPES.savedListingReminder, title, body },
    { event: "saved.listing.reminder", jobId: job.id ?? undefined },
  );

  try {
    await sendSavedListingReminderEmail({
      toEmail: user.email,
      recipientId: userId,
      title,
      body,
      institutionSlug: listing.institutionSlug,
      competitionSlug: listing.slug,
      language: recipientLanguage,
    });
  } catch (error) {
    logger.error("notification.failed", {
      event: "saved.listing.reminder",
      jobId: job.id,
      recipientId: userId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
};
