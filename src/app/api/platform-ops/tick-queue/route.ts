import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { ROWS_KEY } from "@/lib/pagination/page-size";
import { queuePageOf, queuePageSizeOf } from "@/lib/pagination/queue-page";
import {
  isTickQueueSection,
  listTickQueue,
  listTickQueueSection,
  listWaitingRequestOfInstitution,
} from "@/server/institution-verification/name-check-service";

// GET: the staff Centang queue, pending tick requests, name checks due and running name proofs, or
// with ?section= one page of one of those lists and how many it holds. With ?section=requests and
// ?institution=<slug> it answers the one waiting request of that institution.
// platform_ops only, with the MFA the role gate enforces. It reads only and acts on no account, so it
// carries no Rule 16 guard.
export async function GET(request: Request): Promise<Response> {
  try {
    await requireSessionRole(["platform_ops"]);
    const { searchParams } = new URL(request.url);
    const section = searchParams.get("section");
    if (!isTickQueueSection(section)) {
      return NextResponse.json({ tickQueue: await listTickQueue() });
    }
    const institutionSlug = searchParams.get("institution");
    if (section === "requests" && institutionSlug) {
      return NextResponse.json(await listWaitingRequestOfInstitution(institutionSlug));
    }
    const page = queuePageOf(searchParams.get("page"));
    const pageSize = queuePageSizeOf(searchParams.get(ROWS_KEY));
    return NextResponse.json(await listTickQueueSection(section, page, undefined, pageSize));
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
