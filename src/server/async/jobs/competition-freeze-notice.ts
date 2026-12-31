import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/competition-freeze-notice");

import { and, asc, eq, gt, inArray, ne } from "drizzle-orm";
import type { Job } from "bullmq";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionRegistrations,
  competitions,
  financeManualPaymentProofs,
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
import { wordNoticeStepAfterClosedProof } from "@/lib/finance/next-step-after-closed-proof";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import { isCompetitionGuidelineCode } from "@/lib/competitions/competition-guidelines";
import { asSentence } from "@/lib/finance/payment-display";
import { logger } from "@/lib/logger";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_NOTICE_WORDS } from "@/lib/language/words/competition-notice-words";
import { COMPETITION_GUIDELINE_WORDS } from "@/lib/language/words/competition-guideline-words";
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

type Recipient = { userId: string; email: string; language: AppLanguage };
type Notice = { title: string; body: string };
type SkipReason = "competition_not_found" | "no_recipients" | "guideline_unknown";

const DAY_MS = 24 * 60 * 60 * 1000;
const EVENT = "competition.freeze.notice";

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
  language: AppLanguage,
): Notice => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).freeze.organizerFrozen;
  const decisionDate = formatWib(
    new Date(payload.epoch + REPORT_OVERDUE_AFTER_DAYS * DAY_MS),
    "longDate",
    language,
  );
  const staffNote = asSentence(payload.note ?? "");

  return {
    title: words.title,
    body: words.body({ competitionTitle, guidelineText, staffNote, decisionDate }),
  };
};

const wordFrozenWithSuspensionOrganizerNotice = (
  competitionTitle: string,
  language: AppLanguage,
): Notice => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).freeze.organizerFrozenWithSuspension;

  return { title: words.title, body: words.body(competitionTitle) };
};

const wordLiftedOrganizerNotice = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
  language: AppLanguage,
): Notice => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).freeze;
  const staffNote = asSentence(payload.note ?? "");
  const lifted = words.organizerLifted.body(competitionTitle, staffNote);

  return {
    title: words.checkFinishedTitle,
    body: payload.dateCheckRequired ? `${lifted} ${words.organizerLifted.dateCheck}` : lifted,
  };
};

const wordFraudCancelledOrganizerNotice = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
  guidelineText: string,
  language: AppLanguage,
): Notice => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).freeze.organizerFraudCanceled;
  const staffNote = asSentence(payload.note ?? "");
  const otherFrozenTitles = payload.frozenCompetitionTitles ?? [];

  return {
    title: words.title,
    body: words.body({ competitionTitle, guidelineText, staffNote, otherFrozenTitles }),
  };
};

const wordParticipantsNotice = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
  language: AppLanguage,
  paymentDeadlinePassed: boolean,
): Notice => {
  const words = wordsIn(COMPETITION_NOTICE_WORDS, language).freeze;

  if (payload.kind === "frozen") {
    return {
      title: words.participantsFrozen.title,
      body: words.participantsFrozen.body(competitionTitle),
    };
  }

  const registrationSentence = paymentDeadlinePassed
    ? words.participantsLifted.paymentDeadlinePassed
    : words.participantsLifted.registrationStaysSaved;
  const nextSentence = payload.dateCheckRequired
    ? words.participantsLifted.scheduleWillChange
    : registrationSentence;

  return {
    title: words.checkFinishedTitle,
    body: words.participantsLifted.body(competitionTitle, nextSentence),
  };
};

type NoticeWriter = (language: AppLanguage, paymentDeadlinePassed?: boolean) => Notice;

// The writer words the notice in the language of one recipient, and for a participant by whether
// their payment deadline is over. Null when a freeze notice names a guideline item whose text is
// not known, which no language changes.
export const noticeWriterOf = (
  payload: CompetitionFreezeNoticePayload,
  competitionTitle: string,
): NoticeWriter | null => {
  if (payload.audience === "participants") {
    return (language, paymentDeadlinePassed = false) =>
      wordParticipantsNotice(payload, competitionTitle, language, paymentDeadlinePassed);
  }
  if (payload.kind === "lifted") {
    return (language) => wordLiftedOrganizerNotice(payload, competitionTitle, language);
  }
  if (payload.kind === "frozen_with_suspension") {
    return (language) => wordFrozenWithSuspensionOrganizerNotice(competitionTitle, language);
  }

  const guidelineItem = payload.guidelineItem ?? "";
  if (!isCompetitionGuidelineCode(guidelineItem)) return null;

  const wordGuidelineNotice =
    payload.kind === "cancelled_for_fraud"
      ? wordFraudCancelledOrganizerNotice
      : wordFrozenOrganizerNotice;

  return (language) => {
    const guidelineText = wordsIn(COMPETITION_GUIDELINE_WORDS, language).texts[guidelineItem];
    return wordGuidelineNotice(payload, competitionTitle, guidelineText, language);
  };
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
    .select({ userId: users.id, email: users.email, language: users.language })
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

// A team's members can hold no live registration row, as on a forming team, so the team memberships are read too.
const readParticipantRecipients = async (
  db: Database,
  competitionId: string,
): Promise<Recipient[]> => {
  const registrants = await db
    .select({ userId: users.id, email: users.email, language: users.language })
    .from(competitionRegistrations)
    .innerJoin(users, eq(users.id, competitionRegistrations.studentId))
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
      ),
    );

  const teammates = await db
    .select({ userId: users.id, email: users.email, language: users.language })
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

export const wordPaymentDeadlineSentence = (dueAt: Date, language: AppLanguage): string => {
  const deadline = formatWib(dueAt, "longDateTime", language);
  return wordsIn(COMPETITION_NOTICE_WORDS, language).freeze.paymentDeadline(deadline);
};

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

type UnsettledManualPayment = {
  // The payer and, for a team's payment, the active members of the team.
  userIds: string[];
  dueAt: Date;
  // Both null until a proof is sent.
  proofStatus: ManualPaymentProofStatus | null;
  resubmissionAllowed: boolean | null;
};

const readUnsettledManualPayments = async (
  db: Database,
  competitionId: string,
): Promise<UnsettledManualPayment[]> => {
  const payments = await db
    .select({
      id: financePayments.id,
      payerUserId: financePayments.payerUserId,
      dueAt: financePayments.dueAt,
      anchorTeamId: competitionRegistrations.teamId,
      proofStatus: financeManualPaymentProofs.status,
      resubmissionAllowed: financeManualPaymentProofs.resubmissionAllowed,
    })
    .from(financePayments)
    .innerJoin(
      competitionRegistrations,
      eq(competitionRegistrations.id, financePayments.competitionRegistrationId),
    )
    .leftJoin(
      financeManualPaymentProofs,
      eq(financeManualPaymentProofs.paymentId, financePayments.id),
    )
    .where(
      and(
        eq(competitionRegistrations.competitionId, competitionId),
        ne(competitionRegistrations.status, "cancelled"),
        eq(financePayments.origin, "manual_transfer"),
        gt(financePayments.grossAmount, 0),
      ),
    );
  if (payments.length === 0) return [];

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

  return payments.flatMap((payment) => {
    const paymentEvents = events.filter((event) => event.paymentId === payment.id);
    if (SETTLED_PAYMENT_STATUSES.includes(foldPaymentEvents(paymentEvents).status)) return [];
    if (!payment.dueAt) return [];

    const memberIds =
      payment.anchorTeamId === null ? [] : (memberIdsByTeam.get(payment.anchorTeamId) ?? []);
    return [
      {
        userIds: [...new Set([payment.payerUserId, ...memberIds])],
        dueAt: payment.dueAt,
        proofStatus: payment.proofStatus,
        resubmissionAllowed: payment.resubmissionAllowed,
      },
    ];
  });
};

// A voided proof may always be sent again.
const maySendProofAgain = ({ proofStatus, resubmissionAllowed }: UnsettledManualPayment): boolean =>
  proofStatus === "voided" || resubmissionAllowed === true;

// The lower the rank, the more the person can still do about the payment.
const rankByWhatRemains = (payment: UnsettledManualPayment): number => {
  if (payment.proofStatus === null) return 0;
  return maySendProofAgain(payment) ? 1 : 2;
};

const decidesBefore = (payment: UnsettledManualPayment, other: UnsettledManualPayment): boolean => {
  const millisecondsApart = payment.dueAt.getTime() - other.dueAt.getTime();
  if (millisecondsApart !== 0) return millisecondsApart < 0;
  return rankByWhatRemains(payment) < rankByWhatRemains(other);
};

// Each person's payment with the earliest deadline still ahead of `now`, which the lift has just
// moved. Of two with one deadline, the one the person can still act on decides. A payment whose
// proof waits for a decision names no deadline.
const findEarliestPaymentAheadByUser = (
  payments: UnsettledManualPayment[],
  now: Date,
): Map<string, UnsettledManualPayment> => {
  const paymentByUser = new Map<string, UnsettledManualPayment>();
  for (const payment of payments) {
    if (payment.proofStatus === "pending_review") continue;
    if (payment.dueAt.getTime() <= now.getTime()) continue;

    for (const userId of payment.userIds) {
      const earliest = paymentByUser.get(userId);
      if (!earliest || decidesBefore(payment, earliest)) {
        paymentByUser.set(userId, payment);
      }
    }
  }
  return paymentByUser;
};

// What a person may still do by the deadline of a running payment.
const wordRunningPaymentSentence = (
  payment: UnsettledManualPayment,
  now: Date,
  language: AppLanguage,
): string | null => {
  const { dueAt, proofStatus } = payment;
  if (proofStatus === null) return wordPaymentDeadlineSentence(dueAt, language);

  return wordNoticeStepAfterClosedProof({
    mayResubmit: maySendProofAgain(payment),
    deadline: dueAt.toISOString(),
    competitionFrozen: false,
    now,
    language,
  });
};

// The people with a payment that is over and no payment whose deadline is still ahead. A payment is
// over when its deadline has passed and no proof of it waits for a decision: the expiry sweep is
// about to cancel that registration, whatever other proof of the same person still waits.
const findUsersWithAPaymentOverAndNoneAhead = (
  payments: UnsettledManualPayment[],
  now: Date,
): Set<string> => {
  const userIdsWithAPaymentOver = new Set<string>();
  const userIdsWithAPaymentAhead = new Set<string>();
  for (const payment of payments) {
    const isAhead = payment.dueAt.getTime() > now.getTime();
    const isOver = !isAhead && payment.proofStatus !== "pending_review";

    for (const userId of payment.userIds) {
      if (isAhead) userIdsWithAPaymentAhead.add(userId);
      if (isOver) userIdsWithAPaymentOver.add(userId);
    }
  }
  return new Set(
    [...userIdsWithAPaymentOver].filter((userId) => !userIdsWithAPaymentAhead.has(userId)),
  );
};

const isLiftedWithoutDateCheckForParticipants = (
  payload: CompetitionFreezeNoticePayload,
): boolean =>
  payload.kind === "lifted" && payload.audience === "participants" && !payload.dateCheckRequired;

// Tells the organizer or the participants of a competition that staff froze it or lifted the
// freeze. Recipients are read when the job runs, so a member added after the decision is still
// told. Each recipient gets the inbox row first and then the email. A failed email is logged and
// never rethrown, so a retry cannot write a second inbox row to a recipient already reached. A
// payer whose deadline is still ahead, with no proof waiting for a decision, is also told it when
// the lift returns the competition at once. A person with a payment that is over and none still
// ahead is told that its deadline passed, also while another proof of theirs waits for a decision.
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

  const writeNotice = noticeWriterOf(job.data, competition.title);
  if (writeNotice === null) {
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

  const payments = isLiftedWithoutDateCheckForParticipants(job.data)
    ? await readUnsettledManualPayments(db, competitionId)
    : [];
  const paymentAheadByUser = findEarliestPaymentAheadByUser(payments, now);
  const passedUserIds = findUsersWithAPaymentOverAndNoneAhead(payments, now);

  for (const recipient of recipients) {
    const notice = writeNotice(recipient.language, passedUserIds.has(recipient.userId));
    const paymentAhead = paymentAheadByUser.get(recipient.userId);
    const paymentSentence = paymentAhead
      ? wordRunningPaymentSentence(paymentAhead, now, recipient.language)
      : null;
    const body = paymentSentence ? `${notice.body} ${paymentSentence}` : notice.body;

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
        language: recipient.language,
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
