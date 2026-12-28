import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/async/jobs/fee-rule-change-notice");

import { and, asc, eq, inArray } from "drizzle-orm";
import type { Job } from "bullmq";
import { describeFeeTerms } from "@/lib/finance/fee-display";
import { formatFeeRuleStart } from "@/lib/finance/fee-rule-start";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { PAYMENT_NOTICE_WORDS } from "@/lib/language/words/payment-notice-words";
import { logger } from "@/lib/logger";
import { ASYNC_JOB_NAMES, type FeeRuleChangeNoticePayload } from "@/server/async/contracts";
import { MEMBER_ROLES } from "@/server/competitions/competition-access";
import { getDb } from "@/server/db/client";
import {
  financeFeeRuleCancellations,
  financeFeeRuleNotices,
  financeFeeRules,
  institutionMemberships,
  institutions,
  users,
  type FinanceFeeRuleRecord,
} from "@/server/db/schema";
import { countFeeRuleConsents, isInstitutionAskedByRule } from "@/server/finance/fee-rule-audience";
import { listOpenPaidLombas } from "@/server/finance/fee-rule-consent";
import { resolveFeeRule } from "@/server/finance/fee-rule-service";
import { resolveBaseUrl, sendFeeRuleChangeEmail } from "@/server/notifications/notification-email";
import { writeNotification } from "@/server/notifications/notification-service";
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

type Recipient = { userId: string; email: string; language: AppLanguage };
type Institution = { displayName: string; slug: string };
type NoticeWords = { title: string; body: string; linkLine: string };
// Words the notice in the language of one recipient, from facts that are read once.
type NoticeWriter = (language: AppLanguage) => NoticeWords;
type Prepared =
  | { skip: SkipReason }
  | { skip?: undefined; writeNotice: NoticeWriter; recipients: Recipient[] };
type ScheduledNoticeFacts = {
  rule: FinanceFeeRuleRecord;
  previousRule: FinanceFeeRuleRecord | null;
  institution: Institution;
  lombaTitles: string[];
  firstLomba: { title: string; slug: string };
};
type CancelledNoticeFacts = {
  rule: FinanceFeeRuleRecord;
  currentRule: FinanceFeeRuleRecord | null;
  institution: Institution;
};

const EVENT = "fee.rule.change.notice";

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

const readOrganizerRecipients = async (institutionId: string): Promise<Recipient[]> => {
  const rows = await getDb()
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
  const recipientLanguage: AppLanguage = "id";
  return rows.map((row) => ({ ...row, language: recipientLanguage }));
};

const instantBefore = (instant: Date): Date => new Date(instant.getTime() - 1);

export const wordScheduledNotice = (
  facts: ScheduledNoticeFacts,
  language: AppLanguage,
): NoticeWords => {
  const { rule, previousRule, institution, lombaTitles, firstLomba } = facts;
  const words = wordsIn(PAYMENT_NOTICE_WORDS, language).feeChange;
  const start = formatFeeRuleStart(rule.effectiveFrom, language);

  const sentences = [
    ...(previousRule === null
      ? []
      : [words.currentTerms(describeFeeTerms(previousRule, language))]),
    words.newTerms(describeFeeTerms(rule, language)),
    words.approveBefore(start),
    words.approvalScope(institution.displayName),
    words.affectedCompetitions(lombaTitles),
  ];

  const lombaUrl = `${resolveBaseUrl()}/institution/${institution.slug}/competitions/${firstLomba.slug}`;

  return {
    title: words.scheduledTitle(start),
    body: sentences.join(" "),
    linkLine: words.approveLinkLine(firstLomba.title, lombaUrl),
  };
};

export const wordCancelledNotice = (
  facts: CancelledNoticeFacts,
  language: AppLanguage,
): NoticeWords => {
  const { rule, currentRule, institution } = facts;
  const words = wordsIn(PAYMENT_NOTICE_WORDS, language).feeChange;
  const start = formatFeeRuleStart(rule.effectiveFrom, language);
  const stays =
    currentRule === null ? "" : ` ${words.feeStays(describeFeeTerms(currentRule, language))}`;
  const institutionPath = addressInLanguage(language, `/institution/${institution.slug}`);

  return {
    title: words.canceledTitle,
    body: `${words.canceledBody(start)}${stays}`,
    linkLine: words.institutionPageLine(`${resolveBaseUrl()}${institutionPath}`),
  };
};

const readScheduledNoticeWriter = async (
  rule: FinanceFeeRuleRecord,
  institutionId: string,
  institution: Institution,
): Promise<NoticeWriter | null> => {
  const previousRule = await resolveFeeRule(institutionId, instantBefore(rule.effectiveFrom));
  const lombas = await listOpenPaidLombas(institutionId, rule.effectiveFrom);
  const firstLomba = lombas[0];
  if (firstLomba === undefined) return null;

  const lombaTitles = lombas.map((lomba) => lomba.title);
  const facts = { rule, previousRule, institution, lombaTitles, firstLomba };
  return (language) => wordScheduledNotice(facts, language);
};

const readCancelledNoticeWriter = async (
  rule: FinanceFeeRuleRecord,
  institutionId: string,
  institution: Institution,
): Promise<NoticeWriter> => {
  const currentRule = await resolveFeeRule(institutionId, rule.effectiveFrom);
  const facts = { rule, currentRule, institution };
  return (language) => wordCancelledNotice(facts, language);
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

  const writeNotice = await readScheduledNoticeWriter(rule, data.institutionId, institution);
  if (writeNotice === null) return { skip: "not_asked" };

  return { writeNotice, recipients };
};

const prepareCancelledNotice = async (data: FeeRuleChangeNoticePayload): Promise<Prepared> => {
  const rule = await readRule(data.feeRuleId);
  if (!rule) return { skip: "rule_not_found" };

  if (!(await hasCancellationRow(rule.id))) return { skip: "not_cancelled" };

  const institution = await readInstitution(data.institutionId);
  if (!institution) return { skip: "institution_not_found" };

  const recipients = await readOrganizerRecipients(data.institutionId);
  if (recipients.length === 0) return { skip: "no_active_owner_or_staff" };

  const writeNotice = await readCancelledNoticeWriter(rule, data.institutionId, institution);
  return { writeNotice, recipients };
};

const prepareNotice = (data: FeeRuleChangeNoticePayload): Promise<Prepared> =>
  data.kind === "scheduled" ? prepareScheduledNotice(data) : prepareCancelledNotice(data);

const sendEmails = async (
  job: FeeRuleChangeNoticeJob,
  recipients: Recipient[],
  writeNotice: NoticeWriter,
): Promise<void> => {
  for (const recipient of recipients) {
    const words = writeNotice(recipient.language);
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

/**
 * Writes the institution's notice row and its owners' and staff's inbox rows in one transaction,
 * and says whether it did. The key of finance_fee_rule_notices lets one run per rule, institution
 * and kind insert its row, so a run that finds the row already there writes nothing: the
 * institution was told. An inbox write that fails throws and takes the notice row with it, so the
 * retry of the job tells.
 */
const writeNoticeRowWithInboxRows = async (
  data: FeeRuleChangeNoticePayload,
  recipients: Recipient[],
  writeNotice: NoticeWriter,
): Promise<boolean> =>
  getDb().transaction(async (tx) => {
    const inserted = await tx
      .insert(financeFeeRuleNotices)
      .values({ feeRuleId: data.feeRuleId, institutionId: data.institutionId, kind: data.kind })
      .onConflictDoNothing()
      .returning({ feeRuleId: financeFeeRuleNotices.feeRuleId });
    if (inserted.length === 0) return false;

    for (const recipient of recipients) {
      const words = writeNotice(recipient.language);
      await writeNotification(
        tx,
        recipient.userId,
        NOTIFICATION_TYPES.feeRuleChangeNotice,
        words.title,
        words.body,
      );
    }
    return true;
  });

// Tells the active owners and staff of one institution that a fee rule is coming or was cancelled:
// the inbox rows first, then the emails. A scheduled notice is dropped when the rule no longer asks
// the institution or the institution already consented, a cancelled notice when the rule has no
// cancellation, and either when the institution was already told of it. The job's data records
// that the rows were written, so a retry after a failed email writes no row and sends the emails.
export const processFeeRuleChangeNoticeJob = async (job: FeeRuleChangeNoticeJob): Promise<void> => {
  const prepared = await prepareNotice(job.data);

  if (prepared.skip !== undefined) {
    logSkipped(job, prepared.skip);
    return;
  }

  if (job.data.inboxWritten !== true) {
    const wrote = await writeNoticeRowWithInboxRows(
      job.data,
      prepared.recipients,
      prepared.writeNotice,
    );
    if (!wrote) {
      logSkipped(job, "already_told");
      return;
    }
    await job.updateData({ ...job.data, inboxWritten: true });
  }

  await sendEmails(job, prepared.recipients, prepared.writeNotice);
};
