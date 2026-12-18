import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { suggestOpsPaymentSearches } from "@/server/finance/ops-payment-review";

// GET: what the held payments search suggests for the typed words. finance_ops only, with the MFA
// the role gate enforces. It reads only and acts on no account, so it carries no Rule 16 guard.
export async function GET(request: Request): Promise<Response> {
  try {
    await requireSessionRole(["finance_ops"]);
    const query = new URL(request.url).searchParams.get("q") ?? "";
    const suggestions = await suggestOpsPaymentSearches(query);
    return NextResponse.json({ suggestions });
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
