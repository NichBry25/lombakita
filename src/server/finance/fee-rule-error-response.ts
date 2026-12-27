import { NextResponse } from "next/server";
import { OperatorActorError } from "@/server/platform-ops/operator-actor";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { FeeRuleError } from "@/server/finance/fee-rule-service";

export const toFeeRuleErrorResponse = (error: unknown): NextResponse => {
  if (error instanceof FeeRuleError) {
    const { code, message, details, status } = error;
    return NextResponse.json(
      { error: { code, message, ...(details ? { details } : {}) } },
      { status },
    );
  }

  if (error instanceof OperatorActorError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }

  return toAccessDeniedResponse(error);
};
