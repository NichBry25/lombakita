import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/participants/export-cabang");

import { hasPaidCabang } from "@/lib/competitions/paid-competition";
import {
  loadHostedCategories,
  resolveRequestedCabang,
} from "@/server/competitions/hosted-cabang-store";
import type { Database } from "@/server/db/client";
import { ownsCompetition, type ExportCabang } from "@/server/participants/export-service";

export type ExportCabangResolution =
  | { kind: "refused"; response: Response }
  | { kind: "resolved"; cabang: ExportCabang | null };

const notFoundResolution = (): ExportCabangResolution => ({
  kind: "refused",
  response: Response.json({ error: { code: "not_found" } }, { status: 404 }),
});

const categoryRequiredResolution = (): ExportCabangResolution => ({
  kind: "refused",
  response: Response.json(
    {
      error: {
        code: "export_category_required",
        message: "Pilih cabang lomba yang ingin diekspor.",
      },
    },
    { status: 422 },
  ),
});

/**
 * Checks that the workspace owns the competition, then resolves the cabang the export request names.
 * A refusal comes back as the response the route returns. Ownership is checked before the cabang is
 * read, so a refusal tells another workspace nothing about the competition's cabang.
 */
export const resolveExportCabangForOwner = async (
  request: Request,
  institutionId: string,
  competitionId: string,
  db: Database,
): Promise<ExportCabangResolution> => {
  if (!(await ownsCompetition(institutionId, competitionId, db))) return notFoundResolution();

  const requestedCabang = new URL(request.url).searchParams.get("categoryId") ?? undefined;
  const choice = await resolveRequestedCabang(db, competitionId, requestedCabang);
  if (choice.kind === "choice_required") return categoryRequiredResolution();
  if (choice.kind === "not_found") return notFoundResolution();
  if (choice.kind !== "cabang") return { kind: "resolved", cabang: null };

  const categories = await loadHostedCategories(db, competitionId);
  const picked = categories.find((category) => category.id === choice.categoryId);
  if (!picked) return notFoundResolution();

  const cabang: ExportCabang = {
    id: picked.id,
    title: picked.title,
    position: picked.position,
    isPaid: hasPaidCabang([picked]),
    isOnlyCabang: categories.length === 1,
  };
  return { kind: "resolved", cabang };
};
