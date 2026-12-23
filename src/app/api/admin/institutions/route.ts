import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { pageSizeOf, ROWS_KEY } from "@/lib/pagination/page-size";
import { requireSessionRole } from "@/server/auth/session";
import {
  INSTITUTION_LIST_PAGE_SIZE,
  listInstitutionsForPlatformOps,
} from "@/server/institution-verification/verification-service";

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await requireSessionRole(["platform_ops"]);
    const { searchParams } = new URL(request.url);
    const statusFilter = searchParams.get("status") ?? undefined;
    const page = Number.parseInt(searchParams.get("page") ?? "1", 10);

    const result = await listInstitutionsForPlatformOps({
      actorRole: session.user.role,
      statusFilter,
      query: searchParams.get("q") ?? undefined,
      slug: searchParams.get("slug") ?? undefined,
      sort: searchParams.get("sort") ?? undefined,
      page: Number.isNaN(page) ? 1 : page,
      pageSize: pageSizeOf(searchParams.get(ROWS_KEY), INSTITUTION_LIST_PAGE_SIZE),
    });

    return NextResponse.json(result);
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
