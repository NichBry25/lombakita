import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-guidebook-view");

import { and, eq, exists, isNotNull, ne } from "drizzle-orm";
import { buildContentDisposition } from "@/lib/recruiter-verification/verification-document";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitions,
  institutions,
  repostGuidebookFiles,
} from "@/server/db/schema";
import { detectStoredGuidebookType } from "@/server/reposts/repost-guidebook-upload";
import { generatePresignedGetUrl, isR2Available } from "@/server/storage/r2.client";

const GUIDEBOOK_VIEW_URL_EXPIRY_SECONDS = 300;

export type PublicGuidebook = { r2Key: string; fileName: string };

/**
 * One guidebook file of a repost its public page would show, or null when the file is not that
 * repost's, no cabang names it, the values of the repost do not stand on its cabang, or the repost
 * is not publicly visible. It reads nothing about the viewer: every guidebook needs a signed-in
 * viewer.
 */
export const findPublicGuidebook = async (
  competitionId: string,
  fileId: string,
  db: Database = getDb(),
): Promise<PublicGuidebook | null> => {
  const cabangNamingTheFile = db
    .select({ id: competitionCategories.id })
    .from(competitionCategories)
    .where(
      and(
        eq(competitionCategories.competitionId, competitionId),
        eq(competitionCategories.guidebookFileId, repostGuidebookFiles.id),
      ),
    );
  const [row] = await db
    .select({ r2Key: repostGuidebookFiles.r2Key, fileName: repostGuidebookFiles.fileName })
    .from(repostGuidebookFiles)
    .innerJoin(competitions, eq(competitions.id, repostGuidebookFiles.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(repostGuidebookFiles.id, fileId),
        eq(competitions.id, competitionId),
        ne(competitions.channel, "hosted"),
        buildPublicVisibilityCondition(),
        isNotNull(competitions.cabangFieldsMovedAt),
        exists(cabangNamingTheFile),
      ),
    )
    .limit(1);
  return row ?? null;
};

/**
 * A short-lived address for one stored guidebook file, or null when storage is off or the object's
 * bytes no longer match its extension. The bytes are read again because an upload address stays
 * usable for a while after the attach. It checks nothing about the viewer: call it only for a file
 * the viewer may see.
 */
export const signGuidebookAddress = async (guidebook: PublicGuidebook): Promise<string | null> => {
  if (!isR2Available()) return null;
  const contentType = await detectStoredGuidebookType(guidebook.r2Key);
  if (contentType === null) return null;
  const disposition = contentType === "application/pdf" ? "inline" : "attachment";
  return generatePresignedGetUrl(guidebook.r2Key, GUIDEBOOK_VIEW_URL_EXPIRY_SECONDS, {
    responseContentType: contentType,
    responseContentDisposition: buildContentDisposition(disposition, guidebook.fileName),
  });
};
