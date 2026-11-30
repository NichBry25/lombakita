import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/competition-freeze-notice");

import { and, asc, eq, gt, inArray, ne } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitions,
  financePaymentEvents,
  financePayments,
  institutionMemberships,
  institutions,
  teamMemberships,
  teams,
  users,
} from "@/server/db/schema";
import { formatWib } from "@/lib/dates/date-format";
import { foldPaymentEvents } from "@/lib/finance/payment-state";
import { competitionGuidelineTextOf } from "@/lib/competitions/competition-guidelines";
import { asSentence } from "@/lib/finance/payment-display";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type CompetitionFreezeNoticePayload } from "@/server/async/contracts";
import { MEMBER_ROLES } from "@/server/competitions/competition-access";
import { REPORT_OVERDUE_AFTER_DAYS } from "@/server/competitions/competition-report-core";
import { sendCompetitionFreezeNoticeEmail } from "@/server/notifications/notification-email";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type CompetitionFreezeNoticeJob = Job<
  CompetitionFreezeNoticePayload,
  void,
  typeof ASYNC_JOB_NAMES.competitionFreezeNotice
>;

type Recipient = { userId: string; email: string };
type Notice = { title: string; body: string };
type SkipReason = "competition_not_found" | "no_recipients" | "guideline_unknown";

const DAY_MS = 24 * 60 * 60 * 1000;
const EVENT = "competition.freeze.notice";

const LIFT_DATE_CHECK_ORGANIZER_SENTENCE =
  "Batas pendaftaran terlewat selama pemeriksaan. Majukan batas pendaftaran, lalu tekan Tampilkan lagi.";

const logSkipped = (job: CompetitionFreezeNoticeJob, reason: SkipReason): void => {
  logger.warn("notification.skipped", {
    event: EVENT,
    reason,
    jobId: job.id,
    competitionId: job.data.competitionId,
  });
};

const wordFrozenOrganizerNotice = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
  guidelineText: string,
): Notice => {
  const decisionDate = formatWib(
    new Date(payload.epoch + REPORT_OVERDUE_AFTER_DAYS * DAY_MS),
    "longDate",
  );
  const staffNote = asSentence(payload.note ?? "");

  return {
    title: "Kompetisi Anda sedang diperiksa",
    body: `"${competitionTitle}" dibekukan untuk diperiksa. Pedoman: ${guidelineText} Catatan staf: ${staffNote} Staf memutuskan paling lambat ${decisionDate}. Selama pemeriksaan Anda tetap dapat memverifikasi atau menolak bukti transfer.`,
  };
};

const wordLiftedOrganizerNotice = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
): Notice => {
  const staffNote = asSentence(payload.note ?? "");
  const lifted = `"${competitionTitle}" tidak lagi dibekukan. Catatan staf: ${staffNote}`;

  return {
    title: "Pemeriksaan selesai",
    body: payload.dateCheckRequired ? `${lifted} ${LIFT_DATE_CHECK_ORGANIZER_SENTENCE}` : lifted,
  };
};

const wordFraudCancelledOrganizerNotice = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
  guidelineText: string,
): Notice => {
  const staffNote = asSentence(payload.note ?? "");
  const frozenTitles = payload.frozenCompetitionTitles ?? [];
  const quotedTitles = frozenTitles.map((title) => `"${title}"`).join(", ");
  const otherCompetitionsSentence =
    frozenTitles.length > 0
      ? ` Kompetisi Anda yang lain ikut dibekukan sampai staf memutuskan: ${quotedTitles}.`
      : "";

  return {
    title: "Kompetisi Anda dibatalkan",
    body: `"${competitionTitle}" dibatalkan oleh staf Lombakita karena penipuan. Pedoman: ${guidelineText} Catatan staf: ${staffNote} Ruang kerja Anda ditangguhkan.${otherCompetitionsSentence} Jika keberatan, hubungi staf Lombakita lewat halaman kontak.`,
  };
};

const wordParticipantsNotice = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
): Notice => {
  if (payload.kind === "frozen") {
    return {
      title: "Kompetisi sedang diperiksa",
      body: `"${competitionTitle}" sedang diperiksa staf Lombakita. Jangan transfer dulu. Pendaftaranmu tetap tersimpan.`,
    };
  }

  const dateCheckSentence = payload.dateCheckRequired
    ? "Penyelenggara akan memperbarui jadwalnya sebelum pendaftaran dibuka kembali."
    : "Pendaftaranmu tetap tersimpan.";

  return {
    title: "Pemeriksaan selesai",
    body: `"${competitionTitle}" selesai diperiksa. ${dateCheckSentence}`,
  };
};

// Null when a freeze notice names a guideline item whose text is not known.
const wordNotice = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
): Notice | null => {
  if (payload.audience === "participants") return wordParticipantsNotice(payload, competitionTitle);
  if (payload.kind === "lifted") return wordLiftedOrganizerNotice(payload, competitionTitle);

  const guidelineText = competitionGuidelineTextOf(payload.guidelineItem ?? "");
  if (guidelineText === null) return null;

  if (payload.kind === "cancelled_for_fraud") {
    return wordFraudCancelledOrganizerNotice(payload, competitionTitle, guidelineText);
  }
  return wordFrozenOrganizerNotice(payload, competitionTitle, guidelineText);
};

const readCompetitionForNotice = async (db: Database, competitionId: string) => {
  const [competition] = await db
    .select({
      title: competitions.title,
      slug: competitions.slug,
      institutionId: competitions.institutionId,
      institutionSlug: institutions.slug,
    })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(eq(competitions.id, competitionId))
    .limit(1);

  return competition ?? null;
};

const readOrganizerRecipients = async (db: Database, institutionId: string): Promise<Recipient[]> =>
  db
    .select({ userId: users.id, email: users.email })
    .from(institutionMemberships)
    .innerJoin(users, eq(users.id, institutionMemberships.userId))
    .where(
      and(
        eq(institutionMemberships.institutionId, institutionId),
        eq(institutionMemberships.status, "active"),
        inArray(institutionMemberships.membershipRole, [...MEMBER_ROLES]),
      ),
    )
    .orderBy(asc(institutionMemberships.createdAt));

// A teammate who joined while a paid team registered has no registration row of their own, so the
// team memberships are read too.
const readParticipantRecipients = async (
  db: Database,
  competitionId: string,
): Promise<Recipient[]> => {
  const registrants = await db
    .select({ userId: users.id, email: users.email })
    .from(competitionRegistrations)
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  const teammates = await db
    .select({ userId: users.id, email: users.email })
    .from(teamMemberships)
    .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
    .innerJoin(users, eq(users.id, teamMemberships.userId))
    .where(
      and(
        eq(teams.competitionId, competitionId),
        ne(teams.status, "cancelled"),
        eq(teamMemberships.status, "active"),
      ),
    );

  const recipientByUserId = new Map<string, Recipient>();
  for (const recipient of [...registrants, ...teammates]) {
    recipientByUserId.set(recipient.userId, recipient);
  }
  return [...recipientByUserId.values()];
};

const SETTLED_PAYMENT_STATUSES = ["succeeded", "refunded", "expired"];

const wordPaymentDeadlineSentence = (dueAt: Date): string =>
  `Kamu bisa melanjutkan pembayaran sampai ${formatWib(dueAt, "longDate")}.`;

// The active members of each team, so the deadline of a team's payment reaches everyone who may now
// send its proof and not only the payer.
const readActiveMemberUserIdsByTeam = async (
  db: Database,
  teamIds: string[],
): Promise<Map<string, string[]>> => {
  const memberIdsByTeam = new Map<string, string[]>();
  if (teamIds.length === 0) return memberIdsByTeam;

  const members = await db
    .select({ teamId: teamMemberships.teamId, userId: teamMemberships.userId })
    .from(teamMemberships)
    .where(and(inArray(teamMemberships.teamId, teamIds), eq(teamMemberships.status, "active")));

  for (const member of members) {
    memberIdsByTeam.set(member.teamId, [
      ...(memberIdsByTeam.get(member.teamId) ?? []),
      member.userId,
    ]);
  }
  return memberIdsByTeam;
};

// The earliest deadline still ahead of `now` among each person's running manual payments of the
// competition, which the lift has just moved. A person is the payer or, for a team's payment, an
// active member of the team. Nothing is read of the events when no payment is ahead of `now`.
const readEarliestRunningDeadlineByPayer = async (
  db: Database,
  competitionId: string,
  now: Date,
): Promise<Map<string, Date>> => {
  const deadlineByPayer = new Map<string, Date>();

  const payments = await db
    .select({
      id: financePayments.id,
      payerUserId: financePayments.payerUserId,
      dueAt: financePayments.dueAt,
      anchorTeamId: competitionRegistrations.teamId,
    })
    .from(financePayments)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        eq(financePayments.origin, "manual_transfer"),
        gt(financePayments.grossAmount, 0),
        gt(financePayments.dueAt, now),
      ),
    );
  if (payments.length === 0) return deadlineByPayer;

  const events = await db
    .select()
    .from(financePaymentEvents)
    .where(
      inArray(
        financePaymentEvents.paymentId,
        payments.map((payment) => payment.id),
      ),
    );

  const memberIdsByTeam = await readActiveMemberUserIdsByTeam(
    db,
    payments.flatMap((payment) => (payment.anchorTeamId === null ? [] : [payment.anchorTeamId])),
  );

  for (const payment of payments) {
    const paymentEvents = events.filter((event) => event.paymentId === payment.id);
    if (SETTLED_PAYMENT_STATUSES.includes(foldPaymentEvents(paymentEvents).status)) continue;
    if (!payment.dueAt) continue;

    const memberIds =
      payment.anchorTeamId === null ? [] : (memberIdsByTeam.get(payment.anchorTeamId) ?? []);
    for (const userId of new Set([payment.payerUserId, ...memberIds])) {
      const earliest = deadlineByPayer.get(userId);
      if (!earliest || payment.dueAt.getTime() < earliest.getTime()) {
        deadlineByPayer.set(userId, payment.dueAt);
      }
    }
  }
  return deadlineByPayer;
};

const isLiftedWithoutDateCheckForParticipants = (
  payload: CompetitionFreezeNoticePayload,
): boolean =>
  payload.kind === "lifted" && payload.audience === "participants" && !payload.dateCheckRequired;

// Tells the organizer or the participants of a competition that staff froze it or lifted the
// freeze. Recipients are read when the job runs, so a member added after the decision is still
// told. Each recipient gets the inbox row first and then the email. A failed email is logged and
// never rethrown, so a retry cannot write a second inbox row to a recipient already reached. A
// payer of a running payment is also told the new deadline when the lift returns the competition at
// once.
export const processCompetitionFreezeNoticeJob = async (
  job: CompetitionFreezeNoticeJob,
  now: Date = new Date(),
): Promise<void> => {
  const { competitionId, audience } = job.data;
  const db = getDb();

  const competition = await readCompetitionForNotice(db, competitionId);
  if (!competition) {
    logSkipped(job, "competition_not_found");
    return;
  }

  const notice = wordNotice(job.data, competition.title);
  if (notice === null) {
    logSkipped(job, "guideline_unknown");
    return;
  }

  const recipients =
    audience === "organizer"
      ? await readOrganizerRecipients(db, competition.institutionId)
      : await readParticipantRecipients(db, competitionId);
  if (recipients.length === 0) {
    logSkipped(job, "no_recipients");
    return;
  }

  const deadlineByPayer = isLiftedWithoutDateCheckForParticipants(job.data)
    ? await readEarliestRunningDeadlineByPayer(db, competitionId, now)
    : new Map<string, Date>();

  for (const recipient of recipients) {
    const newDeadline = deadlineByPayer.get(recipient.userId);
    const body = newDeadline
      ? `${notice.body} ${wordPaymentDeadlineSentence(newDeadline)}`
      : notice.body;

    await writeInboxNotificationSafely(
      db,
      {
        userId: recipient.userId,
        type: NOTIFICATION_TYPES.competitionFreezeNotice,
        title: notice.title,
        body,
      },
      { event: EVENT, jobId: job.id ?? undefined },
    );

    try {
      await sendCompetitionFreezeNoticeEmail({
        toEmail: recipient.email,
        recipientId: recipient.userId,
        title: notice.title,
        body,
        audience,
        institutionSlug: competition.institutionSlug,
        competitionSlug: competition.slug,
      });
    } catch (error) {
      logger.warn("notification.failed", {
        event: EVENT,
        jobId: job.id,
        recipientId: recipient.userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
};
