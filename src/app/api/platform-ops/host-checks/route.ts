import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { listHostChecksPage } from "@/server/host-trust/host-check-decision-service";
import { queuePageOf } from "@/lib/pagination/queue-page";

// GET: one page of the staff host check queue, open checks on live drafts, oldest first, and how
// many are open. platform_ops only, with
// the MFA the role gate enforces. It reads only and acts on no account, so it carries no Rule 16
// guard.
export async function GET(request: Request): Promise<Response> {
  try {
    await requireSessionRole(["platform_ops"]);
    const page = queuePageOf(new URL(request.url).searchParams.get("page"));
    const { hostChecks, total } = await listHostChecksPage(page);
    return NextResponse.json({ hostChecks, total });
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
