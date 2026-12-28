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
import {
  getHostedCategoriesForEditor,
  setHostedCategoriesForEditor,
} from "@/server/competitions/hosted-cabang-service";
import { readPartEditedAt } from "@/server/competitions/competition-part-edits";
import { getDb } from "@/server/db/client";
import { PAYMENT_INSTRUCTIONS_MISSING_TEXT } from "@/lib/errors/error-copy";
import { FeeRuleError } from "@/server/finance/fee-rule-service";
import { PaymentInstructionsError } from "@/server/institutions/payment-instructions-service";

type RouteContext = { params: Promise<{ competitionId: string }> };

// Saving a price list runs the charging gates, so three error families reach this route. They are
// answered in Indonesian here, as the fee route answers them.
const FEE_RULE_MESSAGES_ID: Partial<Record<FeeRuleError["code"], string>> = {
  fee_rule_not_in_force:
    "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
  fee_rule_currency_unsupported:
    "Mata uang pada tarif layanan tidak didukung. Hubungi tim Lombakita.",
  fee_rule_takes_entire_payment:
    "Tarif layanan yang berlaku akan mengambil seluruh pembayaran peserta. Hubungi tim Lombakita.",
};

const refuse = (error: unknown): Response => {
  if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);

  if (error instanceof PaymentInstructionsError) {
    return NextResponse.json(
      {
        error: { code: error.code, message: PAYMENT_INSTRUCTIONS_MISSING_TEXT },
      },
      { status: error.status },
    );
  }

  if (error instanceof FeeRuleError) {
    return NextResponse.json(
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
  }

  return toAccessDeniedResponse(error);
};

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    const { competitionId } = await context.params;
    const editedAt = await readPartEditedAt(getDb(), {
      competitionId,
      part: "cabang",
      scopeId: competitionId,
    });
    const { categories, locked, minimumLowerableCategoryIds } = await getHostedCategoriesForEditor(
      session.user.id,
      competitionId,
    );
    return NextResponse.json({ categories, locked, minimumLowerableCategoryIds, editedAt });
  } catch (error) {
    return refuse(error);
  }
}

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    assertSessionMatchesExpectedUser(request, session);
    const { competitionId } = await context.params;
    const body: unknown = await request.json().catch(() => null);
    const { categories, locked, minimumLowerableCategoryIds } = await setHostedCategoriesForEditor(
      session.user.id,
      competitionId,
      body,
    );
    return NextResponse.json({ categories, locked, minimumLowerableCategoryIds });
  } catch (error) {
    return refuse(error);
  }
}
