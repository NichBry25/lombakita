import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { isCalendarDate, isClockTime, wibInstant } from "@/server/reposts/repost-wib";
import { enqueueFeeRuleChangeFanout } from "@/server/async/enqueue";
import { requireSessionRole } from "@/server/auth/session";
import { toFeeRuleErrorResponse } from "@/server/finance/fee-rule-error-response";
import {
  createFeeRule,
  FeeRuleError,
  listFeeRules,
  type CreateFeeRuleInput,
} from "@/server/finance/fee-rule-service";

// MFA is enforced inside requireSessionRole. assertSessionRole applies the operational-session
// challenge to every non-self-service role, so this surface is gated on the same choke point as the
// other operational surfaces rather than on a check of its own.
const OPERATIONAL_ROLES = ["finance_ops"] as const;

// Every amount arrives as a client-declared number and none of them are trusted: each is checked to
// be a non-negative safe integer here, and the service re-checks the whole set through the fee
// computation before anything is stored.
const readOptionalAmount = (value: unknown, field: string): number | null => {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  return readAmount(value, field);
};

const readAmount = (value: unknown, field: string): number => {
  const parsed = typeof value === "number" ? value : Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new FeeRuleError(
      "fee_rule_terms_invalid",
      `${field} must be a whole, non-negative amount in the currency's smallest unit`,
    );
  }

  return parsed;
};

const readDate = (value: unknown, field: string, optional: boolean): Date | null => {
  if (optional && (value === null || value === undefined || value === "")) {
    return null;
  }

  const parsed = new Date(String(value));

  if (Number.isNaN(parsed.getTime())) {
    throw new FeeRuleError("fee_rule_effective_window_invalid", `${field} is not a valid date`);
  }

  return parsed;
};

/**
 * The form sends the WIB wall clock of its date-time field as typed, YYYY-MM-DDTHH:mm. It is built
 * into an instant as WIB here and never read by new Date, which uses the zone of the server.
 */
const readStartWallClock = (value: unknown): Date => {
  const parts = typeof value === "string" ? value.split("T") : [];
  const [date = "", time = ""] = parts;

  if (parts.length !== 2 || !isCalendarDate(date) || !isClockTime(time)) {
    throw new FeeRuleError(
      "fee_rule_effective_window_invalid",
      "effectiveFrom must be a WIB date and time written as YYYY-MM-DDTHH:mm",
    );
  }

  return wibInstant(date, time);
};

const toCreateInput = (body: unknown): CreateFeeRuleInput => {
  const payload = (body ?? {}) as Record<string, unknown>;
  const rawInstitutionId = payload.institutionId;
  const effectiveFrom = readStartWallClock(payload.effectiveFrom);

  return {
    institutionId:
      typeof rawInstitutionId === "string" && rawInstitutionId.trim() !== ""
        ? rawInstitutionId.trim()
        : null,
    currency: typeof payload.currency === "string" ? payload.currency.trim().toUpperCase() : "",
    basisPoints: readAmount(payload.basisPoints, "basisPoints"),
    flatAmount: readAmount(payload.flatAmount ?? 0, "flatAmount"),
    minimumFeeAmount: readOptionalAmount(payload.minimumFeeAmount, "minimumFeeAmount"),
    maximumFeeAmount: readOptionalAmount(payload.maximumFeeAmount, "maximumFeeAmount"),
    effectiveFrom,
    effectiveTo: readDate(payload.effectiveTo, "effectiveTo", true),
  };
};

// List every fee rule. finance_ops only.
export async function GET(): Promise<Response> {
  try {
    await requireSessionRole(OPERATIONAL_ROLES);

    return NextResponse.json({ rules: await listFeeRules() }, { status: 200 });
  } catch (error) {
    return toFeeRuleErrorResponse(error);
  }
}

// Record a new fee rule. finance_ops only. Rules are effective-dated, so there is no PATCH. A rate
// change is a new rule taking over from its start. The organisers it changes are told after the rule is
// recorded, and a notice that cannot be queued is logged and never fails the answer.
export async function POST(request: Request): Promise<Response> {
  try {
    const session = await requireSessionRole(OPERATIONAL_ROLES);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const created = await createFeeRule(session.user.id, toCreateInput(body));

    try {
      await enqueueFeeRuleChangeFanout({ feeRuleId: created.id });
    } catch (error) {
      logger.error("fee_rule.notice_enqueue_failed", {
        feeRuleId: created.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return NextResponse.json({ rule: created }, { status: 201 });
  } catch (error) {
    if (error instanceof FeeRuleError && error.details) {
      const { code, message, details, status } = error;
      return NextResponse.json({ error: { code, message, details } }, { status });
    }
    return toFeeRuleErrorResponse(error);
  }
}
