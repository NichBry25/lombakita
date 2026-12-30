import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/organiser-fee-consent");

import { and, asc, desc, eq, gt, isNull, or } from "drizzle-orm";
import { describeFeeTerms } from "@/lib/finance/fee-display";
import { formatFeeRuleStart } from "@/lib/finance/fee-rule-start";
import type { AppLanguage } from "@/lib/language/app-languages";
import type { FeeConsentBannerView } from "@/components/institution/fee-rule-consent-banner";
import { getDb, type Database } from "@/server/db/client";
import { readRequestLanguage } from "@/server/language/request-language";
import {
  financeFeeRuleConsents,
  financeFeeRules,
  institutions,
  competitions,
  type FinanceFeeRuleRecord,
} from "@/server/db/schema";
import { assertCompetitionAccess } from "@/server/competitions/competition-access";
import { countFeeRuleConsents, isInstitutionAskedByRule } from "@/server/finance/fee-rule-audience";
import { isFeeRuleConsentHeld, listOpenPaidLombas } from "@/server/finance/fee-rule-consent";
import { FeeRuleError, resolveFeeRule } from "@/server/finance/fee-rule-service";

// WHAT AN ORGANISER SEES OF A WAITING FEE RULE, AND HOW AN OWNER OR STAFF MEMBER AGREES TO IT
// (FINANCE-D56, DEC-0337).
//
// The reads write nothing. `recordFeeRuleConsent` is the one write: a consent covers every lomba of
// the institution, so it is keyed on the institution and the rule and not on the lomba it was
// pressed from.

const STALE_CONSENT_MESSAGE =
  "Biaya layanan baru saja berubah. Muat ulang halaman lalu periksa lagi.";

type PendingFeeRule = {
  rule: FinanceFeeRuleRecord;
  phase: "scheduled" | "in_force";
  institutionId: string;
};

/**
 * The rules that ask, start after `now`, and will be the rule in force for the institution at
 * their own start. A rule that a later rule replaces, and a cancelled rule, are left out.
 */
export const listUpcomingFeeRules = async (
  institutionId: string,
  now: Date,
  db: Database = getDb(),
): Promise<FinanceFeeRuleRecord[]> => {
  const candidates = await db
    .select()
    .from(financeFeeRules)
    .where(
      and(
        eq(financeFeeRules.asksConsent, true),
        gt(financeFeeRules.effectiveFrom, now),
        or(eq(financeFeeRules.institutionId, institutionId), isNull(financeFeeRules.institutionId)),
      ),
    )
    .orderBy(asc(financeFeeRules.effectiveFrom), asc(financeFeeRules.createdAt));

  const upcoming: FinanceFeeRuleRecord[] = [];
  for (const candidate of candidates) {
    const ruleInForceAtStart = await resolveFeeRule(institutionId, candidate.effectiveFrom, db);
    if (ruleInForceAtStart?.id === candidate.id) upcoming.push(candidate);
  }

  return upcoming;
};

/**
 * The rules that ask, start after `now`, will be in force for the institution at their own start,
 * and that the institution has not consented to. A paid publish queues a scheduled notice for each.
 */
export const listScheduledRulesAwaitingConsent = async (
  institutionId: string,
  now: Date,
  db: Database = getDb(),
): Promise<FinanceFeeRuleRecord[]> => {
  const upcoming = await listUpcomingFeeRules(institutionId, now, db);
  const awaiting: FinanceFeeRuleRecord[] = [];
  for (const rule of upcoming) {
    const consents = await countFeeRuleConsents(rule.id, [institutionId], db);
    if (consents === 0) awaiting.push(rule);
  }
  return awaiting;
};

const isAmongOpenPaidLombas = async (
  institutionId: string,
  competitionId: string,
  at: Date,
  db: Database,
): Promise<boolean> => {
  const lombas = await listOpenPaidLombas(institutionId, at, db);
  return lombas.some((lomba) => lomba.id === competitionId);
};

const findInForceRuleAwaitingConsent = async (
  institutionId: string,
  competitionId: string,
  now: Date,
  db: Database,
): Promise<FinanceFeeRuleRecord | null> => {
  const inForce = await resolveFeeRule(institutionId, now, db);
  if (inForce === null) return null;
  if (!(await isAmongOpenPaidLombas(institutionId, competitionId, now, db))) return null;

  const consentHeld = await isFeeRuleConsentHeld(
    { rule: inForce, institutionId, competitionId },
    db,
  );
  return consentHeld ? null : inForce;
};

const findScheduledRuleAwaitingConsent = async (
  institutionId: string,
  competitionId: string,
  now: Date,
  db: Database,
): Promise<FinanceFeeRuleRecord | null> => {
  const upcoming = await listUpcomingFeeRules(institutionId, now, db);

  for (const rule of upcoming) {
    if (!(await isInstitutionAskedByRule(rule, institutionId, db))) continue;
    if (!(await isAmongOpenPaidLombas(institutionId, competitionId, rule.effectiveFrom, db))) {
      continue;
    }
    const consents = await countFeeRuleConsents(rule.id, [institutionId], db);
    if (consents === 0) return rule;
  }

  return null;
};

/**
 * The fee rule this lomba is waiting on, or null. A rule in force that the institution has not
 * agreed to comes first, then the first scheduled rule that will ask it. Writes nothing.
 */
export const resolvePendingFeeRuleForLomba = async (
  competitionId: string,
  now: Date,
  db: Database = getDb(),
): Promise<PendingFeeRule | null> => {
  const [competition] = await db
    .select({ institutionId: competitions.institutionId })
    .from(competitions)
    .where(eq(competitions.id, competitionId))
    .limit(1);
  if (!competition) return null;

  const institutionId = competition.institutionId;

  const inForce = await findInForceRuleAwaitingConsent(institutionId, competitionId, now, db);
  if (inForce !== null) return { rule: inForce, phase: "in_force", institutionId };

  const scheduled = await findScheduledRuleAwaitingConsent(institutionId, competitionId, now, db);
  if (scheduled !== null) return { rule: scheduled, phase: "scheduled", institutionId };

  return null;
};

/**
 * Records that an owner or staff member of the lomba's institution agrees to the rule the page
 * showed, for every lomba of the institution. The rule is read again on the server and the id the
 * client sent is only compared with it.
 */
export const recordFeeRuleConsent = async (
  actorUserId: string,
  competitionId: string,
  shownFeeRuleId: string,
  shownLanguage: AppLanguage | null,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<"consented" | "already_consented"> => {
  return db.transaction(async (tx) => {
    const { competition, membershipRole } = await assertCompetitionAccess(
      actorUserId,
      competitionId,
      "member",
      tx,
    );

    const earlierConsents = await countFeeRuleConsents(
      shownFeeRuleId,
      [competition.institutionId],
      tx,
    );
    if (earlierConsents > 0) return "already_consented";

    const pending = await resolvePendingFeeRuleForLomba(competitionId, now, tx);
    if (pending === null || pending.rule.id !== shownFeeRuleId) {
      throw new FeeRuleError("fee_rule_consent_stale", STALE_CONSENT_MESSAGE, 409);
    }

    const inserted = await tx
      .insert(financeFeeRuleConsents)
      .values({
        institutionId: competition.institutionId,
        feeRuleId: pending.rule.id,
        consentedByUserId: actorUserId,
        consentedByRole: membershipRole,
        consentedLanguage: shownLanguage,
        feeBasisPoints: pending.rule.basisPoints,
        feeFlatAmount: pending.rule.flatAmount,
        minimumFeeAmount: pending.rule.minimumFeeAmount,
        maximumFeeAmount: pending.rule.maximumFeeAmount,
        currency: pending.rule.currency,
      })
      .onConflictDoNothing({
        target: [financeFeeRuleConsents.institutionId, financeFeeRuleConsents.feeRuleId],
      })
      .returning({ id: financeFeeRuleConsents.id });

    return inserted.length === 0 ? "already_consented" : "consented";
  });
};

export type InstitutionFeeRuleConsent = {
  feeRuleId: string;
  feeBasisPoints: number;
  feeFlatAmount: number;
  minimumFeeAmount: number | null;
  maximumFeeAmount: number | null;
  currency: string;
  effectiveFrom: Date;
  consentedAt: Date;
};

export const listFeeRuleConsentsOfInstitution = async (
  institutionId: string,
  db: Database = getDb(),
): Promise<InstitutionFeeRuleConsent[]> => {
  return db
    .select({
      feeRuleId: financeFeeRuleConsents.feeRuleId,
      feeBasisPoints: financeFeeRuleConsents.feeBasisPoints,
      feeFlatAmount: financeFeeRuleConsents.feeFlatAmount,
      minimumFeeAmount: financeFeeRuleConsents.minimumFeeAmount,
      maximumFeeAmount: financeFeeRuleConsents.maximumFeeAmount,
      currency: financeFeeRuleConsents.currency,
      effectiveFrom: financeFeeRules.effectiveFrom,
      consentedAt: financeFeeRuleConsents.consentedAt,
    })
    .from(financeFeeRuleConsents)
    .innerJoin(financeFeeRules, eq(financeFeeRules.id, financeFeeRuleConsents.feeRuleId))
    .where(eq(financeFeeRuleConsents.institutionId, institutionId))
    .orderBy(desc(financeFeeRuleConsents.consentedAt), desc(financeFeeRuleConsents.id));
};

const readInstitutionDisplayName = async (institutionId: string, db: Database): Promise<string> => {
  const [institution] = await db
    .select({ displayName: institutions.displayName })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  return institution?.displayName ?? "";
};

/** What the manage page of a lomba shows about its waiting fee rule, or null when none waits. */
export const loadFeeConsentBanner = async (
  competitionId: string,
  now: Date = new Date(),
  db: Database = getDb(),
): Promise<FeeConsentBannerView | null> => {
  const pending = await resolvePendingFeeRuleForLomba(competitionId, now, db);
  if (pending === null) return null;

  const { rule, phase, institutionId } = pending;
  const justBeforeStart = new Date(rule.effectiveFrom.getTime() - 1);
  const previous = await resolveFeeRule(institutionId, justBeforeStart, db);
  const institutionName = await readInstitutionDisplayName(institutionId, db);
  // The view is drawn on a page as it stands, so its texts are in the language of the request.
  const language = await readRequestLanguage();

  return {
    feeRuleId: rule.id,
    phase,
    startDateText: formatFeeRuleStart(rule.effectiveFrom, language),
    currentTermsText: previous === null ? null : describeFeeTerms(previous, language),
    newTermsText: describeFeeTerms(rule, language),
    institutionName,
  };
};
