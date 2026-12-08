import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/registrant-reminders/registrant-reminder-service");

import { and, asc, eq, gt, inArray, isNull, lte, or, type SQL } from "drizzle-orm";
import { logger } from "@/lib/logger";
import type { RegistrantReminderKind, SavedListingReminderKind } from "@/server/async/contracts";
import { enqueueRegistrantReminder } from "@/server/async/enqueue";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  institutions,
  registrantReminders,
} from "@/server/db/schema";
import {
  CLOSE_LOOKAHEAD_MS,
  PLACE_HOLDING_REGISTRATION_STATUSES,
  REMINDER_VALID_FOR_MS,
  isReminderDue,
} from "@/server/saved-competitions/saved-listing-reminder-service";

// The lead times and the 09:00 WIB clock of a date-only deadline are those of the saved listing
// reminders: 72 hours and 24 hours.
const SAVED_KIND_BY_REGISTRANT_KIND: Record<RegistrantReminderKind, SavedListingReminderKind> = {
  submission_three_days: "three_days",
  submission_one_day: "one_day",
  event_start_one_day: "one_day",
};

const SUBMISSION_KINDS = ["submission_three_days", "submission_one_day"] as const;

export type DueRegistrantReminder = {
  userId: string;
  categoryId: string;
  competitionId: string;
  reminderKind: RegistrantReminderKind;
  dueFor: Date;
};

export type RegistrantReminderClaimOutcome =
  | "already_claimed"
  | "sent_recently"
  | "enqueued"
  | "enqueue_failed";

export type RegistrantReminderSweepResult = {
  due: number;
  claimed: number;
  enqueueFailed: number;
};

// The holder of the registration row is the recipient. team_memberships is not read, because
// removing a participant cancels that person's row. The caller joins competitionRegistrations,
// competitionCategories, competitions and institutions.
export const registrantReminderRecipientCondition = (): SQL =>
  and(
    buildPublicVisibilityCondition(),
    isNull(competitions.frozenAt),
    isNull(competitions.cancelledAt),
    eq(competitions.channel, "hosted"),
    isNull(competitionCategories.cancelledAt),
    inArray(competitionRegistrations.status, PLACE_HOLDING_REGISTRATION_STATUSES),
  )!;

const isSubmissionKind = (reminderKind: RegistrantReminderKind): boolean =>
  (SUBMISSION_KINDS as readonly string[]).includes(reminderKind);

/**
 * Every reminder due at `now`, sent or not: each registrant of a live cabang, for the cabang's
 * submission deadline and the competition's event start, whose reminder time has been reached within
 * the last 24 hours while the deadline is still ahead. Whether a reminder was already sent is decided
 * by claimAndEnqueueRegistrantReminder. A registrant of two cabang of one competition gets one event
 * start entry per cabang, and the claim sends the first of them only.
 */
export const selectDueRegistrantReminders = async (
  now: Date,
  db: Database = getDb(),
): Promise<DueRegistrantReminder[]> => {
  const windowEnd = new Date(now.getTime() + CLOSE_LOOKAHEAD_MS);

  const rows = await db
    .selectDistinct({
      userId: competitionRegistrations.studentId,
      categoryId: competitionCategories.id,
      competitionId: competitions.id,
      position: competitionCategories.position,
      submissionDeadlineAt: competitionCategories.submissionDeadlineAt,
      submissionDeadlineHasTime: competitionCategories.submissionDeadlineHasTime,
      eventStartAt: competitions.eventStartAt,
    })
    .from(competitionRegistrations)
    .innerJoin(
      competitionCategories,
      eq(competitionCategories.id, competitionRegistrations.categoryId),
    )
    .innerJoin(competitions, eq(competitions.id, competitionCategories.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        registrantReminderRecipientCondition(),
        or(
          and(
            gt(competitionCategories.submissionDeadlineAt, now),
            lte(competitionCategories.submissionDeadlineAt, windowEnd),
          ),
          and(gt(competitions.eventStartAt, now), lte(competitions.eventStartAt, windowEnd)),
        ),
      ),
    )
    .orderBy(
      asc(competitionCategories.position),
      asc(competitionCategories.id),
      asc(competitionRegistrations.studentId),
    );

  const dueReminders: DueRegistrantReminder[] = [];
  for (const row of rows) {
    const { userId, categoryId, competitionId } = row;

    if (row.submissionDeadlineAt !== null && row.submissionDeadlineHasTime !== null) {
      const deadline = {
        closeAt: row.submissionDeadlineAt,
        hasTime: row.submissionDeadlineHasTime,
      };
      for (const reminderKind of SUBMISSION_KINDS) {
        const savedKind = SAVED_KIND_BY_REGISTRANT_KIND[reminderKind];
        if (!isReminderDue(deadline, savedKind, now)) continue;
        dueReminders.push({
          userId,
          categoryId,
          competitionId,
          reminderKind,
          dueFor: row.submissionDeadlineAt,
        });
      }
    }

    if (row.eventStartAt !== null) {
      const eventStart = { closeAt: row.eventStartAt, hasTime: true };
      const savedKind = SAVED_KIND_BY_REGISTRANT_KIND.event_start_one_day;
      if (isReminderDue(eventStart, savedKind, now)) {
        dueReminders.push({
          userId,
          categoryId,
          competitionId,
          reminderKind: "event_start_one_day",
          dueFor: row.eventStartAt,
        });
      }
    }
  }
  return dueReminders;
};

// A kind is not sent again to the same person within a day of its last send. The event start is
// one per competition and the submission kinds are one per cabang.
const hasRecentSend = async (
  reminder: DueRegistrantReminder,
  now: Date,
  db: Database,
): Promise<boolean> => {
  const recentSendCutoff = new Date(now.getTime() - REMINDER_VALID_FOR_MS);
  const sameKindOfSameUser = and(
    eq(registrantReminders.userId, reminder.userId),
    eq(registrantReminders.reminderKind, reminder.reminderKind),
    gt(registrantReminders.sentAt, recentSendCutoff),
  )!;

  if (isSubmissionKind(reminder.reminderKind)) {
    const [recentSend] = await db
      .select({ categoryId: registrantReminders.categoryId })
      .from(registrantReminders)
      .where(and(sameKindOfSameUser, eq(registrantReminders.categoryId, reminder.categoryId)))
      .limit(1);
    return recentSend !== undefined;
  }

  const [recentSend] = await db
    .select({ categoryId: registrantReminders.categoryId })
    .from(registrantReminders)
    .innerJoin(competitionCategories, eq(competitionCategories.id, registrantReminders.categoryId))
    .where(and(sameKindOfSameUser, eq(competitionCategories.competitionId, reminder.competitionId)))
    .limit(1);
  return recentSend !== undefined;
};

/**
 * Sends nothing when the same kind went to the same person within a day, then writes the reminder's
 * row, and enqueues its notice only when the row was new, so a rerun never sends twice. The row is
 * written first, so a failed enqueue loses this reminder. It is logged and not retried.
 */
export const claimAndEnqueueRegistrantReminder = async (
  reminder: DueRegistrantReminder,
  now: Date,
  db: Database = getDb(),
): Promise<RegistrantReminderClaimOutcome> => {
  if (await hasRecentSend(reminder, now, db)) return "sent_recently";

  const claimedRows = await db
    .insert(registrantReminders)
    .values({
      categoryId: reminder.categoryId,
      userId: reminder.userId,
      reminderKind: reminder.reminderKind,
      dueFor: reminder.dueFor,
      sentAt: now,
    })
    .onConflictDoNothing()
    .returning({ categoryId: registrantReminders.categoryId });

  if (claimedRows.length === 0) return "already_claimed";

  try {
    await enqueueRegistrantReminder({
      userId: reminder.userId,
      categoryId: reminder.categoryId,
      reminderKind: reminder.reminderKind,
      dueFor: reminder.dueFor.toISOString(),
      epoch: now.getTime(),
    });
    return "enqueued";
  } catch (error) {
    logger.warn("registrant.reminder.enqueue_failed", {
      userId: reminder.userId,
      categoryId: reminder.categoryId,
      reminderKind: reminder.reminderKind,
      error: error instanceof Error ? error.message : String(error),
    });
    return "enqueue_failed";
  }
};

export const runRegistrantReminderSweep = async (
  now: Date = new Date(),
  db: Database = getDb(),
): Promise<RegistrantReminderSweepResult> => {
  const dueReminders = await selectDueRegistrantReminders(now, db);

  let claimed = 0;
  let enqueueFailed = 0;
  for (const reminder of dueReminders) {
    const outcome = await claimAndEnqueueRegistrantReminder(reminder, now, db);
    if (outcome === "enqueued" || outcome === "enqueue_failed") claimed += 1;
    if (outcome === "enqueue_failed") enqueueFailed += 1;
  }

  return { due: dueReminders.length, claimed, enqueueFailed };
};
