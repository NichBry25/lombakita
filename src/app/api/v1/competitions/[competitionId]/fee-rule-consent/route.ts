import { NextResponse } from "next/server";
import {
  assertSessionMatchesExpectedUser,
  toAccessDeniedResponse,
} from "@/server/auth/access-core";
import { requireAuthenticatedSession } from "@/server/auth/session";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { shownLanguageOf } from "@/server/competitions/paid-consent-terms";
import { FeeRuleError } from "@/server/finance/fee-rule-service";
import { recordFeeRuleConsent } from "@/server/finance/organiser-fee-consent";

type RouteContext = { params: Promise<{ competitionId: string }> };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const refuse = (error: unknown): Response => {
  if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);

  if (error instanceof FeeRuleError) {
    return NextResponse.json(
      { error: { code: error.code, message: error.message } },
      { status: error.status },
    );
  }

  return toAccessDeniedResponse(error);
};

// A SUB-RESOURCE of the competition, because the consent is recorded for its institution and the
// competition's own verbs already mean something else (Rule 17). Owner or staff only (DEC-0337),
// which `recordFeeRuleConsent` enforces; the route reads the body and calls it.
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);

    const { competitionId } = await context.params;
    const payload = await request.json().catch(() => null);
    const body = isRecord(payload) ? payload : {};
    const feeRuleId = typeof body.feeRuleId === "string" ? body.feeRuleId : "";

    const shownLanguage = shownLanguageOf(body.shownLanguage);

    const outcome = await recordFeeRuleConsent(
      session.user.id,
      competitionId,
      feeRuleId,
      shownLanguage,
    );

    if (outcome === "already_consented") {
      return NextResponse.json({ status: "already_consented" }, { status: 200 });
    }
    return NextResponse.json({ status: "consented" }, { status: 201 });
  } catch (error) {
    return refuse(error);
  }
}
