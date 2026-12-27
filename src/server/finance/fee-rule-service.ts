import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/finance/fee-rule-service");

import { and, desc, eq, gt, isNull, lte, notExists, or, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  financeFeeRuleCancellations,
  financeFeeRules,
  institutions,
  type FinanceFeeRuleRecord,
} from "@/server/db/schema";
import {
  assertOperatorHasNoInstitutionRelationship,
  OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
} from "@/server/institution-verification/operator-institution-conflict";
import {
  recordOperatorAuditEntry,
  resolveOperatorActor,
} from "@/server/platform-ops/operator-actor";
import {
  computePlatformFee,
  FeeComputationError,
  findFeeRuleRejection,
  type FeeRuleTerms,
} from "@/lib/finance/fee";
import type { describeFeeTerms } from "@/lib/finance/fee-display";
import {
  earliestFeeRuleStart,
  earliestFeeRuleStartMinute,
  feeRuleStartTooEarlyMessage,
} from "@/lib/finance/fee-rule-start";
import { isSupportedCurrency } from "@/lib/finance/money";

// The audit event a fee-rule write records. A literal rather than a shared enum: the audit table's
// event_type is free text, and the MFA events are the only ones with a shared constant today.
const FEE_RULE_CREATED_EVENT = "finance_fee_rule_created";

export type FeeRuleErrorCode =
  | "fee_rule_currency_unsupported"
  | "fee_rule_not_in_force"
  | "fee_rule_takes_entire_payment"
  | "fee_rule_terms_invalid"
  | "fee_rule_effective_window_invalid"
  | "fee_rule_start_too_early"
  | "fee_rule_institution_not_found"
  | "fee_rule_not_found"
  | "fee_rule_not_cancellable"
  | "fee_rule_cancel_too_late"
  | "fee_rule_cancel_exposes_rule"
  | "fee_rule_consent_stale";

// What the sentence of a refusal names, for a page that words it in the language of its reader.
export type FeeRuleErrorDetails = {
  // The first start a rule saved now may take, as an ISO time.
  earliestStart?: string;
  // The rule that would take over an institution with too little notice.
  exposedRule?: {
    scope: "global" | "institution";
    terms: Parameters<typeof describeFeeTerms>[0];
    effectiveFrom: string;
  };
};

export class FeeRuleError extends Error {
  constructor(
    public readonly code: FeeRuleErrorCode,
    message: string,
    public readonly status: number = 422,
    public readonly details?: FeeRuleErrorDetails,
  ) {
    super(message);
    this.name = "FeeRuleError";
  }
}

/**
 * The fee rule in force for `institutionId` at instant `at`.
 *
 * An institution-scoped rule beats the global default (`institution_id IS NULL`) whenever both are
 * in force, and among rules of the same scope the one that started most recently wins. Overlapping
 * windows are therefore resolved rather than rejected: a rule written today to start tomorrow
 * simply takes over tomorrow, without anyone having to close the previous one first. A cancelled
 * rule is never in force.
 *
 * Returns null when nothing is in force. That is a real state — no commercial rate is seeded — and
 * the caller decides what it means rather than being handed a fabricated default.
 */
export const resolveFeeRule = async (
  institutionId: string,
  at: Date,
  db: Database = getDb(),
): Promise<FinanceFeeRuleRecord | null> => {
  const [rule] = await db
    .select()
    .from(financeFeeRules)
    .where(
      and(
        or(eq(financeFeeRules.institutionId, institutionId), isNull(financeFeeRules.institutionId)),
        lte(financeFeeRules.effectiveFrom, at),
        or(isNull(financeFeeRules.effectiveTo), gt(financeFeeRules.effectiveTo, at)),
        notExists(
          db
            .select({ feeRuleId: financeFeeRuleCancellations.feeRuleId })
            .from(financeFeeRuleCancellations)
            .where(eq(financeFeeRuleCancellations.feeRuleId, financeFeeRules.id)),
        ),
      ),
    )
    // Institution-scoped first (NULL institution_id sorts last), then most recently effective. Two
    // rules sharing an `effective_from` are broken by which was WRITTEN last — `id` is a random
    // uuid, so ordering on it alone would resolve a same-instant pair arbitrarily while reading as
    // if it picked the newer one.
    .orderBy(
      sql`case when ${financeFeeRules.institutionId} is null then 1 else 0 end`,
      desc(financeFeeRules.effectiveFrom),
      desc(financeFeeRules.createdAt),
      desc(financeFeeRules.id),
    )
    .limit(1);

  return rule ?? null;
};

/**
 * The fee rule in force for `institutionId` at `at`, or a refusal when there is none.
 *
 * `resolveFeeRule` returning null is a real state (no commercial rate is seeded) and a caller that
 * is about to PRICE something cannot proceed through it. The failure mode this exists to prevent is
 * quiet rather than loud: treating "no rule" as zero would compute a valid-looking payment carrying
 * a zero platform fee, record it as a completed split, and accrue nothing, with every downstream
 * assertion passing. A refusal is recoverable by configuring a rule; a ledger of silently free
 * transactions is not.
 *
 * Any path that turns money on uses this. `resolveFeeRule` stays available for paths that can
 * legitimately observe the absence, such as a read-only preview asking "is a rate configured yet".
 */
export const requireFeeRuleInForce = async (
  institutionId: string,
  at: Date,
  db: Database = getDb(),
): Promise<FinanceFeeRuleRecord> => {
  const rule = await resolveFeeRule(institutionId, at, db);

  if (!rule) {
    throw new FeeRuleError(
      "fee_rule_not_in_force",
      "No platform fee rule is in force. Paid registration cannot be enabled until one is configured",
    );
  }

  return rule;
};

/**
 * The pure fee terms carried by a stored rule.
 *
 * Refuses a rule whose currency this system does not support, rather than pricing a payment in a
 * currency nothing else in the stack can interpret.
 */
export const toFeeRuleTerms = (rule: FinanceFeeRuleRecord): FeeRuleTerms => {
  if (!isSupportedCurrency(rule.currency)) {
    throw new FeeRuleError(
      "fee_rule_currency_unsupported",
      `Fee rule is denominated in unsupported currency ${rule.currency}`,
    );
  }

  return {
    basisPoints: rule.basisPoints,
    flatAmount: rule.flatAmount,
    minimumFeeAmount: rule.minimumFeeAmount,
    maximumFeeAmount: rule.maximumFeeAmount,
    currency: rule.currency,
  };
};

export type CreateFeeRuleInput = {
  // NULL is the platform-wide default rule, which names no institution.
  institutionId: string | null;
  currency: string;
  basisPoints: number;
  flatAmount: number;
  minimumFeeAmount: number | null;
  maximumFeeAmount: number | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

const assertStorableTerms = (input: CreateFeeRuleInput): FeeRuleTerms => {
  if (!isSupportedCurrency(input.currency)) {
    throw new FeeRuleError(
      "fee_rule_currency_unsupported",
      `Currency ${input.currency} is not supported`,
    );
  }

  const terms: FeeRuleTerms = {
    basisPoints: input.basisPoints,
    flatAmount: input.flatAmount,
    minimumFeeAmount: input.minimumFeeAmount,
    maximumFeeAmount: input.maximumFeeAmount,
    currency: input.currency,
  };

  // Arithmetic validity, borrowed from the computation itself rather than restated. A probe gross of
  // 0 exercises every bound and range check in `assertTerms` without depending on an amount.
  try {
    computePlatformFee(0, terms);
  } catch (error) {
    if (error instanceof FeeComputationError) {
      throw new FeeRuleError("fee_rule_terms_invalid", error.message);
    }
    throw error;
  }

  // Configuration validity, which arithmetic cannot detect: a 100% rate computes cleanly and clamps
  // to a zero institution net. Refused here because no later stage will.
  if (findFeeRuleRejection(terms) === "fee_rule_takes_entire_payment") {
    throw new FeeRuleError(
      "fee_rule_takes_entire_payment",
      "A rule at 100% takes the institution's entire payment and leaves it nothing on its own sale",
    );
  }

  return terms;
};

/**
 * Records a new fee rule, and one audit row naming who wrote it, in one transaction.
 *
 * THERE IS NO EDIT. Rules are effective-dated, so a rate change is a NEW rule taking over from a
 * date; editing one in place would rewrite the terms that already-recorded payments were priced
 * under. Payments snapshot their own figures, so an edit would not corrupt them. It would do
 * something worse, and leave the ledger disagreeing with the rule it names as its authority.
 *
 * A GLOBAL rule names no institution, but `platform_ops_audit_logs_target_present_chk` requires a
 * user or an institution on every row. `targetUserId` is therefore set to the ACTOR, following
 * `appendMfaAuditEvent`, with the rule id carried in metadata. The audit's subject is the operator
 * who changed platform pricing, which is the fact worth attributing. That placeholder is not a
 * self-action, so there is no actor-is-target refusal here.
 *
 * The acting account is resolved from the database first, inside the one transaction, and a rule
 * scoped to an institution may not be written by an operator tied to it (LAUNCH-D136).
 *
 * A rule starts at least 14 times 24 hours after the save and has no end.
 */
export const createFeeRule = async (
  actorUserId: string,
  input: CreateFeeRuleInput,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<FinanceFeeRuleRecord> => {
  assertStorableTerms(input);

  if (input.effectiveTo !== null) {
    throw new FeeRuleError(
      "fee_rule_effective_window_invalid",
      "A fee rule has no end date. A rate change is a new rule that takes over from its start",
    );
  }

  if (input.effectiveFrom < earliestFeeRuleStart(now)) {
    throw new FeeRuleError("fee_rule_start_too_early", feeRuleStartTooEarlyMessage(now), 422, {
      earliestStart: earliestFeeRuleStartMinute(now).toISOString(),
    });
  }

  return db.transaction(async (tx) => {
    const actor = await resolveOperatorActor(tx, actorUserId, ["finance_ops"]);

    if (input.institutionId !== null) {
      const [institution] = await tx
        .select({ id: institutions.id })
        .from(institutions)
        .where(eq(institutions.id, input.institutionId))
        .limit(1);

      if (!institution) {
        throw new FeeRuleError("fee_rule_institution_not_found", "Institution not found", 404);
      }

      await assertOperatorHasNoInstitutionRelationship(
        tx,
        actor,
        input.institutionId,
        OPERATOR_ACTOR_CONFLICTED_ACTION_MESSAGE,
      );
    }

    const [created] = await tx
      .insert(financeFeeRules)
      .values({
        institutionId: input.institutionId,
        currency: input.currency,
        basisPoints: input.basisPoints,
        flatAmount: input.flatAmount,
        minimumFeeAmount: input.minimumFeeAmount,
        maximumFeeAmount: input.maximumFeeAmount,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: input.effectiveTo,
        // The save instant is the instant the start was checked against.
        createdAt: now,
        asksConsent: true,
      })
      .returning();

    if (!created) {
      throw new FeeRuleError("fee_rule_terms_invalid", "Fee rule could not be recorded");
    }

    await recordOperatorAuditEntry(tx, actor, {
      targetUserId: actor.userId,
      targetInstitutionId: input.institutionId,
      eventType: FEE_RULE_CREATED_EVENT,
      metadata: {
        feeRuleId: created.id,
        scope: input.institutionId === null ? "global" : "institution",
        currency: input.currency,
        basisPoints: input.basisPoints,
        flatAmount: input.flatAmount,
        minimumFeeAmount: input.minimumFeeAmount,
        maximumFeeAmount: input.maximumFeeAmount,
        effectiveFrom: input.effectiveFrom.toISOString(),
        effectiveTo: input.effectiveTo?.toISOString() ?? null,
      },
    });

    return created;
  });
};

export type FeeRuleListEntry = FinanceFeeRuleRecord & {
  institutionSlug: string | null;
  institutionName: string | null;
  cancelledAt: Date | null;
};

/**
 * Every fee rule, newest effective window first, with the institution each names.
 *
 * A cancelled rule stays in the list, marked by its cancellation instant, so a caller can show it
 * as cancelled and leave it out of the rules in force.
 *
 * Unscoped by design: this is the platform-wide pricing surface, reached only through the
 * `finance_ops` gate, and an operator setting a global rate has to see the institution-scoped rules
 * that will override it.
 */
export const listFeeRules = async (db: Database = getDb()): Promise<FeeRuleListEntry[]> => {
  const rows = await db
    .select({
      rule: financeFeeRules,
      institutionSlug: institutions.slug,
      institutionName: institutions.displayName,
      cancelledAt: financeFeeRuleCancellations.cancelledAt,
    })
    .from(financeFeeRules)
    .leftJoin(institutions, eq(institutions.id, financeFeeRules.institutionId))
    .leftJoin(
      financeFeeRuleCancellations,
      eq(financeFeeRuleCancellations.feeRuleId, financeFeeRules.id),
    )
    .orderBy(desc(financeFeeRules.effectiveFrom), desc(financeFeeRules.createdAt));

  return rows.map((row) => ({
    ...row.rule,
    institutionSlug: row.institutionSlug,
    institutionName: row.institutionName,
    cancelledAt: row.cancelledAt,
  }));
};
