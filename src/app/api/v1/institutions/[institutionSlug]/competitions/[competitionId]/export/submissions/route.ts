import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import { resolveExportCabangForOwner } from "@/server/participants/export-cabang";
import { ExportOwnershipError, exportSubmissionsAsCsv } from "@/server/participants/export-service";

type RouteContext = {
  params: Promise<{ institutionSlug: string; competitionId: string }>;
};

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const session = await requireAuthenticatedSession();
    const { institutionSlug, competitionId } = await context.params;
    const db = getDb();
    const { institutionId } = await requireAdminInstitutionBySlug(
      session.user.id,
      institutionSlug,
      db,
    );

    const resolution = await resolveExportCabangForOwner(request, institutionId, competitionId, db);
    if (resolution.kind === "refused") return resolution.response;
    const { cabang } = resolution;

    const csv = await exportSubmissionsAsCsv(
      institutionId,
      session.user.id,
      competitionId,
      db,
      cabang,
    );
    const date = formatWibDateStamp(new Date());
    const cabangPart = cabang && !cabang.isOnlyCabang ? `-cabang-${cabang.position + 1}` : "";

    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="submissions-${competitionId}${cabangPart}-${date}.csv"`,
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
