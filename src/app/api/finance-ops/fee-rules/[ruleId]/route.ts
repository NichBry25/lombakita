import { NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { enqueueFeeRuleChangeNotice } from "@/server/async/enqueue";
import type { FeeRuleChangeNoticePayload } from "@/server/async/contracts";
import { requireSessionRole } from "@/server/auth/session";
import { cancelFeeRule } from "@/server/finance/fee-rule-cancel";
import { toFeeRuleErrorResponse } from "@/server/finance/fee-rule-error-response";
import { FeeRuleError } from "@/server/finance/fee-rule-service";

const OPERATIONAL_ROLES = ["finance_ops"] as const;

type RouteContext = {
  params: Promise<{ ruleId: string }>;
};

// A notice that cannot be queued is logged and never fails the cancel, which has already committed.
const enqueueNoticeLoggingFailure = async (payload: FeeRuleChangeNoticePayload): Promise<void> => {
  try {
    await enqueueFeeRuleChangeNotice(payload);
  } catch (error) {
    logger.error("fee_rule.notice_enqueue_failed", {
      feeRuleId: payload.feeRuleId,
      institutionId: payload.institutionId,
      kind: payload.kind,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

// Cancels a scheduled fee rule. The rule row stays and a cancellation row is added. finance_ops
// only. It acts on platform pricing and not on the caller's own account, so it reads no
// expected-user header.
export async function DELETE(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireSessionRole(OPERATIONAL_ROLES);
    const { ruleId } = await context.params;

    const cancellation = await cancelFeeRule(session.user.id, ruleId);

    for (const institutionId of cancellation.toldInstitutionIds) {
      await enqueueNoticeLoggingFailure({ feeRuleId: ruleId, institutionId, kind: "cancelled" });
    }

    for (const takeover of cancellation.takeovers) {
      await enqueueNoticeLoggingFailure({
        feeRuleId: takeover.feeRuleId,
        institutionId: takeover.institutionId,
        kind: "scheduled",
      });
    }

    return NextResponse.json({ rule: cancellation.rule }, { status: 200 });
  } catch (error) {
    if (error instanceof FeeRuleError && error.details) {
      const { code, message, details, status } = error;
      return NextResponse.json({ error: { code, message, details } }, { status });
    }
    return toFeeRuleErrorResponse(error);
  }
}
