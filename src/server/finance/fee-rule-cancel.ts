import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/fee-rule-cancel");

import { eq } from "drizzle-orm";
import { describeFeeTerms } from "@/lib/finance/fee-display";
import {
  earliestFeeRuleStart,
  FEE_RULE_NOTICE_DAYS,
  formatFeeRuleStart,
} from "@/lib/finance/fee-rule-start";
import { getDb, type Database } from "@/server/db/client";
import { financeFeeRuleCancellations, financeFeeRules } from "@/server/db/schema";
import type { FinanceFeeRuleRecord } from "@/server/db/schema";
import {
  assertOperatorHasNoInstitutionRelationship,
  OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
} from "@/server/institution-verification/operator-institution-conflict";
import {
  recordOperatorAuditEntry,
  resolveOperatorActor,
} from "@/server/platform-ops/operator-actor";
import type {
  OperatorActorTransaction,
  ResolvedPlatformOpsActor,
} from "@/server/platform-ops/operator-actor";
import {
  findRulesExposedByCancel,
  listInstitutionsAskedByRule,
} from "@/server/finance/fee-rule-audience";
import { FeeRuleError, type FeeRuleErrorDetails } from "@/server/finance/fee-rule-service";

const FEE_RULE_CANCELLED_EVENT = "finance_fee_rule_cancelled";

const HOUR_MS = 60 * 60 * 1000;

export type FeeRuleCancellation = {
  rule: FinanceFeeRuleRecord;
  toldInstitutionIds: string[];
  takeovers: Array<{ feeRuleId: string; institutionId: string }>;
};

const notCancellableError = (): FeeRuleError =>
  new FeeRuleError(
    "fee_rule_not_cancellable",
    "Aturan ini sudah berlaku atau sudah dibatalkan.",
    409,
  );

const readRuleForCancel = async (
  tx: OperatorActorTransaction,
  feeRuleId: string,
): Promise<FinanceFeeRuleRecord> => {
  const [rule] = await tx
    .select()
    .from(financeFeeRules)
    .where(eq(financeFeeRules.id, feeRuleId))
    .limit(1)
    .for("update");

  if (!rule) {
    throw new FeeRuleError("fee_rule_not_found", "Fee rule not found", 404);
  }

  return rule;
};

const assertRuleStartsLaterThanAnHour = (rule: FinanceFeeRuleRecord, now: Date): void => {
  if (rule.effectiveFrom.getTime() <= now.getTime()) {
    throw notCancellableError();
  }

  if (rule.effectiveFrom.getTime() <= now.getTime() + HOUR_MS) {
    throw new FeeRuleError(
      "fee_rule_cancel_too_late",
      "Aturan ini mulai berlaku kurang dari 1 jam lagi dan tidak bisa dibatalkan.",
      409,
    );
  }
};

const exposedRuleMessageOf = (exposedRule: FinanceFeeRuleRecord): string => {
  const scope = exposedRule.institutionId === null ? "global" : "institusi ini";
  const start = formatFeeRuleStart(exposedRule.effectiveFrom, "id");

  return `Membatalkan aturan ini membuat aturan ${scope} ${describeFeeTerms(exposedRule, "id")} yang mulai ${start} berlaku untuk institusi ini kurang dari ${FEE_RULE_NOTICE_DAYS} hari setelah pembatalan, sehingga institusi tidak sempat menyetujui.`;
};

const exposedRuleDetailsOf = (exposedRule: FinanceFeeRuleRecord): FeeRuleErrorDetails => {
  const { basisPoints, flatAmount, minimumFeeAmount, maximumFeeAmount, currency } = exposedRule;

  return {
    exposedRule: {
      scope: exposedRule.institutionId === null ? "global" : "institution",
      terms: { basisPoints, flatAmount, minimumFeeAmount, maximumFeeAmount, currency },
      effectiveFrom: exposedRule.effectiveFrom.toISOString(),
    },
  };
};

const assertNoTakeoverWithShortNotice = async (
  tx: OperatorActorTransaction,
  takeovers: FeeRuleCancellation["takeovers"],
  now: Date,
): Promise<void> => {
  const shortNoticeBefore = earliestFeeRuleStart(now).getTime();

  for (const takeover of takeovers) {
    const [exposedRule] = await tx
      .select()
      .from(financeFeeRules)
      .where(eq(financeFeeRules.id, takeover.feeRuleId))
      .limit(1);

    if (exposedRule && exposedRule.effectiveFrom.getTime() < shortNoticeBefore) {
      throw new FeeRuleError(
        "fee_rule_cancel_exposes_rule",
        exposedRuleMessageOf(exposedRule),
        409,
        exposedRuleDetailsOf(exposedRule),
      );
    }
  }
};

const recordCancellationAudit = async (
  tx: OperatorActorTransaction,
  actor: ResolvedPlatformOpsActor,
  rule: FinanceFeeRuleRecord,
): Promise<void> => {
  await recordOperatorAuditEntry(tx, actor, {
    targetUserId: actor.userId,
    targetInstitutionId: rule.institutionId,
    eventType: FEE_RULE_CANCELLED_EVENT,
    metadata: {
      feeRuleId: rule.id,
      scope: rule.institutionId === null ? "global" : "institution",
      effectiveFrom: rule.effectiveFrom.toISOString(),
    },
  });
};

/**
 * Cancels a scheduled fee rule before it starts, and records one audit row naming who did it.
 *
 * A rule is never edited (DEC-0133), so a cancel is a row of its own in
 * `finance_fee_rule_cancellations` and the rule row stays as it was. The rule row is locked first,
 * so a second cancel of the same rule waits for this transaction to end and then finds the first
 * cancellation, and the key of the cancellation table refuses it.
 *
 * A cancel is refused within an hour of the start, because the institutions the rule asked can no
 * longer be told in time. It is also refused when cancelling an institution's rule would let a
 * later asking rule take effect for that institution with less than 14 days of notice, because the
 * institution then has no time to consent before it applies.
 *
 * The returned institutions are those the cancelled rule asked, and the takeovers are the rules that
 * now take over from it for an institution that has not consented. Both are to be told by the caller.
 */
export const cancelFeeRule = async (
  actorUserId: string,
  feeRuleId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<FeeRuleCancellation> => {
  return db.transaction(async (tx) => {
    const actor = await resolveOperatorActor(tx, actorUserId, ["finance_ops"]);
    const rule = await readRuleForCancel(tx, feeRuleId);

    if (rule.institutionId !== null) {
      await assertOperatorHasNoInstitutionRelationship(
        tx,
        actor,
        rule.institutionId,
        OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
      );
    }

    assertRuleStartsLaterThanAnHour(rule, now);

    const toldInstitutionIds = await listInstitutionsAskedByRule(rule, tx);

    const cancellations = await tx
      .insert(financeFeeRuleCancellations)
      .values({ feeRuleId: rule.id, cancelledByUserId: actor.userId, cancelledAt: now })
      .onConflictDoNothing({ target: financeFeeRuleCancellations.feeRuleId })
      .returning();

    if (cancellations.length === 0) {
      throw notCancellableError();
    }

    const takeovers = await findRulesExposedByCancel(rule, now, tx);
    await assertNoTakeoverWithShortNotice(tx, takeovers, now);

    await recordCancellationAudit(tx, actor, rule);

    return { rule, toldInstitutionIds, takeovers };
  });
};
