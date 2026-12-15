import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireOwnerInstitutionBySlug } from "@/server/institution-members/member-service";
import {
  PaymentInstructionsError,
  generateSavedQrisViewUrl,
} from "@/server/institutions/payment-instructions-service";

type RouteContext = { params: Promise<{ institutionSlug: string }> };

// GET returns a short-lived link to the QRIS image this institution has saved.
//
// OWNER-ONLY, like the instructions it belongs to. The request names no key: the image is the one on
// the institution resolved out of the slug, so no request can ask for another institution's QRIS.
export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    const { institutionSlug } = await context.params;
    const db = getDb();
    const { institutionId } = await requireOwnerInstitutionBySlug(
      session.user.id,
      institutionSlug,
      db,
    );

    const url = await generateSavedQrisViewUrl(institutionId, db);
    return NextResponse.json({ url });
  } catch (error) {
    if (error instanceof PaymentInstructionsError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status },
      );
    }
    return toAccessDeniedResponse(error);
  }
}
