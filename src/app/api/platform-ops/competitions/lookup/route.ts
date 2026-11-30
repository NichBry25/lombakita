import { NextResponse } from "next/server";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import { requireSessionRole } from "@/server/auth/session";
import { lookupCompetitionBySlugs } from "@/server/moderation/lookup-service";

// Platform ops support lookup: resolve a competition by its institution slug and its competition
// slug. platform_ops only.
export async function GET(request: Request): Promise<Response> {
  try {
    await requireSessionRole(["platform_ops"]);

    const { searchParams } = new URL(request.url);
    const institutionSlug = (searchParams.get("institution") ?? "").trim();
    const competitionSlug = (searchParams.get("competition") ?? "").trim();
    if (!institutionSlug || !competitionSlug) {
      return NextResponse.json(
        {
          error: {
            code: "competition_slugs_required",
            message: "institution and competition query parameters are required",
          },
        },
        { status: 400 },
      );
    }

    const result = await lookupCompetitionBySlugs(institutionSlug, competitionSlug);
    if (!result) {
      return NextResponse.json(
        {
          error: {
            code: "competition_not_found",
            message: "No competition matches those slugs",
          },
        },
        { status: 404 },
      );
    }

    return NextResponse.json({ competition: result }, { status: 200 });
  } catch (error) {
    return toAccessDeniedResponse(error);
  }
}
