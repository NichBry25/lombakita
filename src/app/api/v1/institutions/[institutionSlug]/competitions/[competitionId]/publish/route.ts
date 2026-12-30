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
import { readSeenLastEditedAt } from "@/server/competitions/competition-part-edits";
import {
  assertCompetitionInInstitution,
  type PublishOptions,
} from "@/server/competitions/competition-service";
import {
  parseShownFeeWaves,
  shownLanguageOf,
  type ShownFeeTerms,
} from "@/server/competitions/paid-consent-terms";
import { logger } from "@/lib/logger";
import { FeeRuleError } from "@/server/finance/fee-rule-service";
import { publishOrOpenHostCheck } from "@/server/host-trust/host-check-service";

// A paid publish reads the fee rule in force, so its refusal reaches this route. It is answered in
// Indonesian here, as the fee route answers it.
const FEE_RULE_MESSAGES_ID: Partial<Record<FeeRuleError["code"], string>> = {
  fee_rule_not_in_force:
    "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
  fee_rule_currency_unsupported:
    "Mata uang pada tarif layanan tidak didukung. Hubungi tim Lombakita.",
  fee_rule_takes_entire_payment:
    "Tarif layanan yang berlaku akan mengambil seluruh pembayaran peserta. Hubungi tim Lombakita.",
};

const toFeeRuleRefusal = (error: FeeRuleError): Response =>
  NextResponse.json(
    {
      error: {
        code: error.code,
        message:
          FEE_RULE_MESSAGES_ID[error.code] ??
          "Tarif layanan Lombakita tidak dapat digunakan saat ini.",
      },
    },
    { status: error.status },
  );

const invalidShownWavesError = (): CompetitionError =>
  new CompetitionError("competition_invalid_payload", 400, "shownWaves is malformed", {
    fields: ["shownWaves"],
  });

// What the screen of the account that presses showed: the fee rule and every wave. Absent terms are
// left absent, and a shownWaves that is present but malformed is refused.
const readShownFeeTerms = (body: Record<string, unknown>): ShownFeeTerms | undefined => {
  const { feeRuleId, shownWaves } = body;
  if (shownWaves === undefined) return undefined;
  const waves = parseShownFeeWaves(shownWaves);
  if (waves === null || typeof feeRuleId !== "string") throw invalidShownWavesError();
  return { feeRuleId, waves, language: shownLanguageOf(body.shownLanguage) };
};

const readPublishOptions = async (request: Request): Promise<PublishOptions> => {
  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { feeDisclosureAcknowledged: false };
  }
  const fields = body as Record<string, unknown>;
  return {
    feeDisclosureAcknowledged: fields.feeDisclosureAcknowledged === true,
    shownFeeTerms: readShownFeeTerms(fields),
    seenLastEditedAt: readSeenLastEditedAt(fields),
  };
};

export async function POST(
  request: Request,
  context: { params: Promise<{ institutionSlug: string; competitionId: string }> },
): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    // Rule 16 — publishing acts on the calling user's own institution (mirrors
    // api/v1/candidate/me/profile/route.ts:40). A publish rendered for Account A must not land on
    // Account B after a cookie flip in the same browser.
    assertSessionMatchesExpectedUser(request, session);
    const { institutionSlug, competitionId } = await context.params;
    await assertCompetitionInInstitution(institutionSlug.trim().toLowerCase(), competitionId);
    const options = await readPublishOptions(request);
    // A page from before the field still publishes, and this line says how often that happens.
    if (options.seenLastEditedAt === undefined) {
      logger.warn("competition.publish.seen_time_missing", { competitionId });
    }
    const result = await publishOrOpenHostCheck(session.user.id, competitionId, undefined, options);
    if (result.outcome === "host_check_opened") {
      return NextResponse.json(
        { hostCheck: result.hostCheck, consentCarried: result.consentCarried },
        { status: 202 },
      );
    }
    return NextResponse.json({ competition: result.competition });
  } catch (error) {
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    if (error instanceof FeeRuleError) return toFeeRuleRefusal(error);
    return toAccessDeniedResponse(error);
  }
}
