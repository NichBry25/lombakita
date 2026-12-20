import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/fee-rule-change-notice");

import { and, asc, eq, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";
import type { Job } from "bullmq";
import { describeFeeTerms } from "@/lib/finance/fee-display";
import { formatFeeRuleStart } from "@/lib/finance/fee-rule-start";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type FeeRuleChangeNoticePayload } from "@/server/async/contracts";
import { MEMBER_ROLES } from "@/server/competitions/competition-access";
import { getDb } from "@/server/db/client";
import {
  financeFeeRuleCancellations,
  financeFeeRules,
  institutionMemberships,
  institutions,
  notifications,
  users,
  type FinanceFeeRuleRecord,
} from "@/server/db/schema";
import { countFeeRuleConsents, isInstitutionAskedByRule } from "@/server/finance/fee-rule-audience";
import { listOpenPaidLombas } from "@/server/finance/fee-rule-consent";
import { resolveFeeRule } from "@/server/finance/fee-rule-service";
import { writeInboxNotificationSafely } from "@/server/notifications/inbox-write";
import { resolveBaseUrl, sendFeeRuleChangeEmail } from "@/server/notifications/notification-email";
import { NOTIFICATION_TYPES } from "@/server/notifications/notification-types";

export type FeeRuleChangeNoticeJob = Job<
  FeeRuleChangeNoticePayload,
  void,
  typeof ASYNC_JOB_NAMES.feeRuleChangeNotice
>;

type SkipReason =
  | "rule_not_found"
  | "institution_not_found"
  | "not_asked"
  | "already_consented"
  | "not_cancelled"
  | "already_told"
  | "no_active_owner_or_staff";

type Recipient = { userId: string; email: string };
type Institution = { displayName: string; slug: string };
type NoticeWords = { title: string; body: string; linkLine: string };
type Prepared =
  | { skip: SkipReason }
  | { skip?: undefined; words: NoticeWords; recipients: Recipient[] };

const EVENT = "fee.rule.change.notice";

const MINUTE_MS = 60 * 1000;

const logSkipped = (job: FeeRuleChangeNoticeJob, reason: SkipReason): void => {
  const { feeRuleId, institutionId, kind } = job.data;
  logger.warn("fee_rule_change.notice_skipped", { feeRuleId, institutionId, kind, reason });
};

const readRule = async (feeRuleId: string): Promise<FinanceFeeRuleRecord | null> => {
  const [rule] = await getDb()
    .select()
    .from(financeFeeRules)
    .where(eq(financeFeeRules.id, feeRuleId))
    .limit(1);
  return rule ?? null;
};

const readInstitution = async (institutionId: string): Promise<Institution | null> => {
  const [institution] = await getDb()
    .select({ displayName: institutions.displayName, slug: institutions.slug })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  return institution ?? null;
};

const hasCancellationRow = async (feeRuleId: string): Promise<boolean> => {
  const [cancellation] = await getDb()
    .select({ feeRuleId: financeFeeRuleCancellations.feeRuleId })
    .from(financeFeeRuleCancellations)
    .where(eq(financeFeeRuleCancellations.feeRuleId, feeRuleId))
    .limit(1);
  return cancellation !== undefined;
};

const readOrganizerRecipients = async (institutionId: string): Promise<Recipient[]> =>
  getDb()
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

const instantBefore = (instant: Date): Date => new Date(instant.getTime() - 1);

const wordScheduledNotice = async (
  rule: FinanceFeeRuleRecord,
  institutionId: string,
  institution: Institution,
): Promise<NoticeWords | null> => {
  const start = formatFeeRuleStart(rule.effectiveFrom);
  const previous = await resolveFeeRule(institutionId, instantBefore(rule.effectiveFrom));
  const lombas = await listOpenPaidLombas(institutionId, rule.effectiveFrom);
  const firstLomba = lombas[0];
  if (firstLomba === undefined) return null;

  const titles = lombas.map((lomba) => lomba.title).join(", ");
  const sentences = [
    ...(previous === null ? [] : [`Biaya saat ini ${describeFeeTerms(previous)}.`]),
    `Biaya baru ${describeFeeTerms(rule)}.`,
    `Setujui sebelum ${start} agar pendaftaran berbayar tetap dibuka.`,
    `Persetujuan berlaku untuk semua lomba ${institution.displayName}.`,
    `Lomba yang terdampak: ${titles}.`,
  ];

  const lombaUrl = `${resolveBaseUrl()}/institution/${institution.slug}/competitions/${firstLomba.slug}`;

  return {
    title: `Biaya layanan Lombakita berubah mulai ${start}`,
    body: sentences.join(" "),
    linkLine: `Buka lomba ${firstLomba.title} untuk menyetujui: ${lombaUrl}`,
  };
};

const wordCancelledNotice = async (
  rule: FinanceFeeRuleRecord,
  institutionId: string,
  institution: Institution,
): Promise<NoticeWords> => {
  const start = formatFeeRuleStart(rule.effectiveFrom);
  const current = await resolveFeeRule(institutionId, rule.effectiveFrom);
  const stays = current === null ? "" : ` Biaya tetap ${describeFeeTerms(current)}.`;

  return {
    title: "Perubahan biaya layanan Lombakita dibatalkan",
    body: `Biaya baru yang dijadwalkan mulai ${start} tidak jadi berlaku.${stays}`,
    linkLine: `Buka halaman lembaga di ${resolveBaseUrl()}/institution/${institution.slug}.`,
  };
};

/**
 * An institution is told of a rule once. It was told when one of its owners or staff holds an inbox
 * row of this notice with the title the notice would write now. The title names the start to the
 * minute, so the row counts as this rule's only when no other asking rule of the institution or of
 * no institution starts in that minute, as when a rule is cancelled and saved again for the same
 * start.
 */
const wasInstitutionToldOfRule = async (
  rule: FinanceFeeRuleRecord,
  institutionId: string,
  recipients: Recipient[],
  title: string,
): Promise<boolean> => {
  const recipientIds = recipients.map((recipient) => recipient.userId);
  const [heldRow] = await getDb()
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        inArray(notifications.userId, recipientIds),
        eq(notifications.type, NOTIFICATION_TYPES.feeRuleChangeNotice),
        eq(notifications.title, title),
      ),
    )
    .limit(1);
  if (heldRow === undefined) return false;

  const minuteStart = Math.floor(rule.effectiveFrom.getTime() / MINUTE_MS) * MINUTE_MS;
  const [ruleOfSameMinute] = await getDb()
    .select({ id: financeFeeRules.id })
    .from(financeFeeRules)
    .where(
      and(
        ne(financeFeeRules.id, rule.id),
        eq(financeFeeRules.asksConsent, true),
        or(eq(financeFeeRules.institutionId, institutionId), isNull(financeFeeRules.institutionId)),
        gte(financeFeeRules.effectiveFrom, new Date(minuteStart)),
        lt(financeFeeRules.effectiveFrom, new Date(minuteStart + MINUTE_MS)),
      ),
    )
    .limit(1);

  return ruleOfSameMinute === undefined;
};

const prepareScheduledNotice = async (data: FeeRuleChangeNoticePayload): Promise<Prepared> => {
  const rule = await readRule(data.feeRuleId);
  if (!rule) return { skip: "rule_not_found" };

  const institution = await readInstitution(data.institutionId);
  if (!institution) return { skip: "institution_not_found" };

  if (!(await isInstitutionAskedByRule(rule, data.institutionId, getDb()))) {
    return { skip: "not_asked" };
  }

  const consents = await countFeeRuleConsents(rule.id, [data.institutionId]);
  if (consents > 0) return { skip: "already_consented" };

  const recipients = await readOrganizerRecipients(data.institutionId);
  if (recipients.length === 0) return { skip: "no_active_owner_or_staff" };

  const words = await wordScheduledNotice(rule, data.institutionId, institution);
  if (words === null) return { skip: "not_asked" };

  // A retry of a job that wrote its rows still sends its emails.
  if (data.inboxWritten !== true) {
    const told = await wasInstitutionToldOfRule(rule, data.institutionId, recipients, words.title);
    if (told) return { skip: "already_told" };
  }

  return { words, recipients };
};

const prepareCancelledNotice = async (data: FeeRuleChangeNoticePayload): Promise<Prepared> => {
  const rule = await readRule(data.feeRuleId);
  if (!rule) return { skip: "rule_not_found" };

  if (!(await hasCancellationRow(rule.id))) return { skip: "not_cancelled" };

  const institution = await readInstitution(data.institutionId);
  if (!institution) return { skip: "institution_not_found" };

  const recipients = await readOrganizerRecipients(data.institutionId);
  if (recipients.length === 0) return { skip: "no_active_owner_or_staff" };

  const words = await wordCancelledNotice(rule, data.institutionId, institution);
  return { words, recipients };
};

const prepareNotice = (data: FeeRuleChangeNoticePayload): Promise<Prepared> =>
  data.kind === "scheduled" ? prepareScheduledNotice(data) : prepareCancelledNotice(data);

// The inbox rows are written once. The job's data records that they were, so a retry after a
// failed email writes no row again.
const writeInboxRowsOnce = async (
  job: FeeRuleChangeNoticeJob,
  recipients: Recipient[],
  words: NoticeWords,
): Promise<void> => {
  if (job.data.inboxWritten === true) return;

  for (const recipient of recipients) {
    await writeInboxNotificationSafely(
      getDb(),
      {
        userId: recipient.userId,
        type: NOTIFICATION_TYPES.feeRuleChangeNotice,
        title: words.title,
        body: words.body,
      },
      { event: EVENT, jobId: job.id ?? undefined },
    );
  }
  await job.updateData({ ...job.data, inboxWritten: true });
};

const sendEmails = async (
  job: FeeRuleChangeNoticeJob,
  recipients: Recipient[],
  words: NoticeWords,
): Promise<void> => {
  for (const recipient of recipients) {
    try {
      await sendFeeRuleChangeEmail({
        toEmail: recipient.email,
        recipientId: recipient.userId,
        title: words.title,
        body: words.body,
        linkLine: words.linkLine,
      });
    } catch (error) {
      logger.error("notification.failed", {
        event: EVENT,
        jobId: job.id,
        recipientId: recipient.userId,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }
};

// Tells the active owners and staff of one institution that a fee rule is coming or was cancelled:
// the inbox row first for every recipient, then the emails. A scheduled notice is dropped when the
// rule no longer asks the institution or the institution already consented, and a cancelled notice
// is dropped when the rule has no cancellation.
export const processFeeRuleChangeNoticeJob = async (job: FeeRuleChangeNoticeJob): Promise<void> => {
  const prepared = await prepareNotice(job.data);

  if (prepared.skip !== undefined) {
    logSkipped(job, prepared.skip);
    return;
  }

  await writeInboxRowsOnce(job, prepared.recipients, prepared.words);
  await sendEmails(job, prepared.recipients, prepared.words);
};
