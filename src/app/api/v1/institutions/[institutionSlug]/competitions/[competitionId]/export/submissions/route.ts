import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { ExportOwnershipError, exportSubmissionsAsCsv } from "@/server/participants/export-service";

type RouteContext = {
  params: Promise<{ institutionSlug: string; competitionId: string }>;
};

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    const { institutionSlug, competitionId } = await context.params;
    const db = getDb();
    const { institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug,
      db,
    );

    const csv = await exportSubmissionsAsCsv(institutionId, competitionId, db);
    const date = formatWibDateStamp(new Date());

    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="submissions-${competitionId}-${date}.csv"`,
      },
    });
  } catch (error) {
    if (error instanceof ExportOwnershipError) {
      return Response.json({ error: { code: "not_found" } }, { status: 404 });
    }
    if (error instanceof CompetitionError) return toCompetitionErrorResponse(error);
    return toAccessDeniedResponse(error);
  }
}
