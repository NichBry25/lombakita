import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/saved-competitions/saved-listing-reminder-service");

import { and, eq, exists, gt, inArray, isNull, lte, ne, not, or, sql, type SQL } from "drizzle-orm";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { logger } from "@/lib/logger";
import type { SavedListingDeadlineKind, SavedListingReminderKind } from "@/server/async/contracts";
import { enqueueSavedListingReminder } from "@/server/async/enqueue";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitionSaves,
  competitions,
  institutions,
  savedListingReminders,
  teamMemberships,
} from "@/server/db/schema";
import { competitionHasCabangSql } from "@/server/reposts/repost-public-sql";
import { wibInstant } from "@/server/reposts/repost-wib";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const LEAD_HOURS_BY_REMINDER_KIND: Record<SavedListingReminderKind, number> = {
  three_days: 72,
  one_day: 24,
};
const REMINDER_KINDS = Object.keys(LEAD_HOURS_BY_REMINDER_KIND) as SavedListingReminderKind[];

// A date-only close is 23:59 WIB of its date, and its reminders are counted from 09:00 WIB of that date.
const DATE_ONLY_REMINDER_CLOCK_WIB = "09:00";

// A reminder is sent when it is at most this old. After a worker outage a reminder older than this
// is not sent late.
const REMINDER_VALID_FOR_MS = DAY_MS;

// The widest lead is 72 hours, plus the 15 hours between 09:00 and 23:59 of a date-only close.
const CLOSE_LOOKAHEAD_MS = 4 * DAY_MS;

// A hosted registration in these states holds a place. pending_payment is written by no code path
// but stays in the enum.
const PLACE_HOLDING_REGISTRATION_STATUSES = ["confirmed", "pending_payment"] as const;

type SavedListingClose = {
  userId: string;
  competitionId: string;
  deadlineKind: SavedListingDeadlineKind;
  closeAt: Date;
  hasTime: boolean;
};

export type DueSavedListingReminder = SavedListingClose & {
  reminderKind: SavedListingReminderKind;
};

export type SavedListingReminderClaimOutcome = "already_claimed" | "enqueued" | "enqueue_failed";

export type SavedListingReminderSweepResult = {
  due: number;
  claimed: number;
  enqueueFailed: number;
};

const CABANG_CLOSE_COLUMNS = {
  registration_close: {
    closeAt: competitionCategories.registrationEndAt,
    hasTime: competitionCategories.registrationEndHasTime,
  },
  submission_deadline: {
    closeAt: competitionCategories.submissionDeadlineAt,
    hasTime: competitionCategories.submissionDeadlineHasTime,
  },
} as const;

/** The instant a reminder of a close is due, from its lead time and whether the close states a time. */
export const savedListingReminderTimeOf = (
  close: { closeAt: Date; hasTime: boolean },
  reminderKind: SavedListingReminderKind,
): Date => {
  const leadMs = LEAD_HOURS_BY_REMINDER_KIND[reminderKind] * HOUR_MS;
  if (close.hasTime) return new Date(close.closeAt.getTime() - leadMs);

  const closeDate = formatWibDateStamp(close.closeAt);
  const nineOnCloseDate = wibInstant(closeDate, DATE_ONLY_REMINDER_CLOCK_WIB);
  return new Date(nineOnCloseDate.getTime() - leadMs);
};

const isReminderDue = (
  close: { closeAt: Date; hasTime: boolean },
  reminderKind: SavedListingReminderKind,
  now: Date,
): boolean => {
  const reminderTime = savedListingReminderTimeOf(close, reminderKind);
  const isReminderTimeReached = reminderTime.getTime() <= now.getTime();
  const isReminderFresh = reminderTime.getTime() > now.getTime() - REMINDER_VALID_FOR_MS;
  const isCloseAhead = close.closeAt.getTime() > now.getTime();
  return isReminderTimeReached && isReminderFresh && isCloseAhead;
};

const savedListingIsLiveCondition = (): SQL =>
  and(
    buildPublicVisibilityCondition(),
    isNull(competitions.frozenAt),
    isNull(competitions.cancelledAt),
  )!;

// The saver holds a place among the registrations the scope selects, as their own registration or
// as an active member of a team that has one. A teammate who joined after the team registered has
// no registration row of their own, which is why the second part reads the membership.
const saverHoldsPlaceInRegistrations = (db: Database, registrationScope: SQL): SQL => {
  const ownRegistration = db
    .select({ id: competitionRegistrations.id })
    .from(competitionRegistrations)
    .where(
      and(
        registrationScope,
        eq(competitionRegistrations.studentId, competitionSaves.userId),
        inArray(competitionRegistrations.status, PLACE_HOLDING_REGISTRATION_STATUSES),
      ),
    );

  const registeredTeamMembership = db
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.teamId, teamMemberships.teamId),
    )
    .where(
      and(
        eq(teamMemberships.userId, competitionSaves.userId),
        eq(teamMemberships.status, "active"),
        registrationScope,
        inArray(competitionRegistrations.status, PLACE_HOLDING_REGISTRATION_STATUSES),
      ),
    );

  return or(exists(ownRegistration), exists(registeredTeamMembership))!;
};

// The saver holds a place anywhere in the hosted competition.
const saverHoldsPlaceInListing = (db: Database): SQL =>
  saverHoldsPlaceInRegistrations(db, eq(competitionRegistrations.competitionId, competitions.id));

// The saver holds a place in the cabang the reminder is for, in the same two ways as above. A
// place in another cabang of the competition does not count, because each cabang is entered alone.
const saverHoldsPlaceInCabang = (db: Database): SQL =>
  saverHoldsPlaceInRegistrations(
    db,
    and(
      eq(competitionRegistrations.competitionId, competitions.id),
      sql`${competitionRegistrations.categoryId} = ${competitionCategories.id}`,
    )!,
  );

// The closes of a competition that holds cabang come from its cabang, one per distinct time,
// because competitions.registration_end_at holds only the latest of them. A cancelled cabang has none.
const selectSavedCabangCloses = async (
  deadlineKind: SavedListingDeadlineKind,
  now: Date,
  windowEnd: Date,
  db: Database,
): Promise<SavedListingClose[]> => {
  const { closeAt, hasTime } = CABANG_CLOSE_COLUMNS[deadlineKind];

  const rows = await db
    .selectDistinct({
      userId: competitionSaves.userId,
      competitionId: competitionSaves.competitionId,
      closeAt,
      hasTime,
    })
    .from(competitionSaves)
    .innerJoin(competitions, eq(competitions.id, competitionSaves.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(competitionCategories, eq(competitionCategories.competitionId, competitions.id))
    .where(
      and(
        savedListingIsLiveCondition(),
        gt(closeAt, now),
        lte(closeAt, windowEnd),
        isNull(competitionCategories.cancelledAt),
        or(ne(competitions.channel, "hosted"), not(saverHoldsPlaceInCabang(db)))!,
      ),
    );

  const closes: SavedListingClose[] = [];
  for (const row of rows) {
    // The cabang table checks that a close and its has-time flag are both set or both null.
    if (row.closeAt === null || row.hasTime === null) continue;
    closes.push({ ...row, closeAt: row.closeAt, hasTime: row.hasTime, deadlineKind });
  }
  return closes;
};

// A hosted competition with no cabang has one close, at its own clock time, and no submission deadline reminder.
const selectSavedHostedCloses = async (
  now: Date,
  windowEnd: Date,
  db: Database,
): Promise<SavedListingClose[]> => {
  const rows = await db
    .select({
      userId: competitionSaves.userId,
      competitionId: competitionSaves.competitionId,
      closeAt: competitions.registrationEndAt,
    })
    .from(competitionSaves)
    .innerJoin(competitions, eq(competitions.id, competitionSaves.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        savedListingIsLiveCondition(),
        eq(competitions.channel, "hosted"),
        not(competitionHasCabangSql),
        gt(competitions.registrationEndAt, now),
        lte(competitions.registrationEndAt, windowEnd),
        not(saverHoldsPlaceInListing(db)),
      ),
    );

  const closes: SavedListingClose[] = [];
  for (const row of rows) {
    if (row.closeAt === null) continue;
    closes.push({
      userId: row.userId,
      competitionId: row.competitionId,
      closeAt: row.closeAt,
      hasTime: true,
      deadlineKind: "registration_close",
    });
  }
  return closes;
};

/**
 * Every reminder due at `now`, sent or not: each save of a visible listing, for each distinct close
 * of it, whose reminder time has been reached within the last 24 hours while the close is still ahead.
 * Whether a reminder was already sent is decided by claimAndEnqueueSavedListingReminder.
 */
export const selectDueSavedListingReminders = async (
  now: Date,
  db: Database = getDb(),
): Promise<DueSavedListingReminder[]> => {
  const windowEnd = new Date(now.getTime() + CLOSE_LOOKAHEAD_MS);

  const registrationCloses = await selectSavedCabangCloses(
    "registration_close",
    now,
    windowEnd,
    db,
  );
  const submissionDeadlines = await selectSavedCabangCloses(
    "submission_deadline",
    now,
    windowEnd,
    db,
  );
  const hostedCloses = await selectSavedHostedCloses(now, windowEnd, db);

  const closes = [...registrationCloses, ...submissionDeadlines, ...hostedCloses];
  return closes.flatMap((close) =>
    REMINDER_KINDS.filter((reminderKind) => isReminderDue(close, reminderKind, now)).map(
      (reminderKind) => ({ ...close, reminderKind }),
    ),
  );
};

/**
 * Writes the reminder's row, and enqueues its notice only when the row was new, so a rerun never
 * sends twice. The row is written first, so a failed enqueue loses this reminder. It is logged and
 * not retried.
 */
export const claimAndEnqueueSavedListingReminder = async (
  reminder: DueSavedListingReminder,
  now: Date,
  db: Database = getDb(),
): Promise<SavedListingReminderClaimOutcome> => {
  const claimedRows = await db
    .insert(savedListingReminders)
    .values({
      competitionId: reminder.competitionId,
      userId: reminder.userId,
      deadlineKind: reminder.deadlineKind,
      reminderKind: reminder.reminderKind,
      closeAt: reminder.closeAt,
      sentAt: now,
    })
    .onConflictDoNothing()
    .returning({ competitionId: savedListingReminders.competitionId });

  if (claimedRows.length === 0) return "already_claimed";

  try {
    await enqueueSavedListingReminder({
      userId: reminder.userId,
      competitionId: reminder.competitionId,
      deadlineKind: reminder.deadlineKind,
      reminderKind: reminder.reminderKind,
      closeAt: reminder.closeAt.toISOString(),
    });
    return "enqueued";
  } catch (error) {
    logger.warn("saved.listing.reminder.enqueue_failed", {
      userId: reminder.userId,
      competitionId: reminder.competitionId,
      deadlineKind: reminder.deadlineKind,
      reminderKind: reminder.reminderKind,
      error: error instanceof Error ? error.message : String(error),
    });
    return "enqueue_failed";
  }
};

export const runSavedListingReminderSweep = async (
  now: Date = new Date(),
  db: Database = getDb(),
): Promise<SavedListingReminderSweepResult> => {
  const dueReminders = await selectDueSavedListingReminders(now, db);

  let claimed = 0;
  let enqueueFailed = 0;
  for (const reminder of dueReminders) {
    const outcome = await claimAndEnqueueSavedListingReminder(reminder, now, db);
    if (outcome !== "already_claimed") claimed += 1;
    if (outcome === "enqueue_failed") enqueueFailed += 1;
  }

  return { due: dueReminders.length, claimed, enqueueFailed };
};
