import { requireAuthenticatedSession } from "@/server/auth/session";
import { requireAdminInstitutionBySlug } from "@/server/institution-members/member-service";
import { getDb } from "@/server/db/client";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { hasPaidCabang } from "@/lib/competitions/paid-competition";
import { toAccessDeniedResponse } from "@/server/auth/access-core";
import {
  CompetitionError,
  toCompetitionErrorResponse,
} from "@/server/competitions/competition-core";
import {
  loadHostedCategories,
  resolveRequestedCabang,
} from "@/server/competitions/hosted-cabang-store";
import {
  ExportOwnershipError,
  exportSubmissionsAsCsv,
  ownsCompetition,
  type ExportCabang,
} from "@/server/participants/export-service";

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

    // Ownership is checked before the cabang is read, so a refusal tells another workspace
    // nothing about the competition's cabang.
    if (!(await ownsCompetition(institutionId, competitionId, db))) {
      return Response.json({ error: { code: "not_found" } }, { status: 404 });
    }
    const requestedCabang = new URL(request.url).searchParams.get("categoryId") ?? undefined;
    const choice = await resolveRequestedCabang(db, competitionId, requestedCabang);
    if (choice.kind === "choice_required") {
      return Response.json(
        {
          error: {
            code: "export_category_required",
            message: "Pilih cabang lomba yang ingin diekspor.",
          },
        },
        { status: 422 },
      );
    }
    if (choice.kind === "not_found") {
      return Response.json({ error: { code: "not_found" } }, { status: 404 });
    }

    let cabang: ExportCabang | null = null;
    if (choice.kind === "cabang") {
      const categories = await loadHostedCategories(db, competitionId);
      const picked = categories.find((category) => category.id === choice.categoryId);
      if (!picked) return Response.json({ error: { code: "not_found" } }, { status: 404 });
      cabang = {
        id: picked.id,
        title: picked.title,
        position: picked.position,
        isPaid: hasPaidCabang([picked]),
        isOnlyCabang: categories.length === 1,
      };
    }

    const csv = await exportSubmissionsAsCsv(institutionId, competitionId, db, cabang);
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
