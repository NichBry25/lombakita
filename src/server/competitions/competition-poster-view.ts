import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-poster-view");

import { and, asc, eq, ne } from "drizzle-orm";
import { buildContentDisposition } from "@/lib/recruiter-verification/verification-document";
import { REPOST_IMAGE_EXTENSIONS } from "@/lib/reposts/repost-image-rules";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import { competitionImages, competitions, institutions } from "@/server/db/schema";
import { detectStoredPosterType } from "@/server/reposts/repost-stored-image";
import { generatePresignedGetUrl, isR2Available } from "@/server/storage/r2.client";

// Long enough to open a tab, short enough that a copied address is not a lasting hand-out.
const POSTER_VIEW_URL_EXPIRY_SECONDS = 300;

export type PublicPoster = {
  r2Key: string;
  position: number;
  channel: (typeof competitions.$inferSelect)["channel"];
};

/**
 * One poster of a competition its public page would show, or null when the image is not that
 * competition's or the competition is not publicly visible. It reads nothing about the viewer:
 * a poster of any channel but hosted still needs a signed-in viewer.
 */
export const findPublicPoster = async (
  competitionId: string,
  imageId: string,
  db: Database = getDb(),
): Promise<PublicPoster | null> => {
  const [row] = await db
    .select({
      r2Key: competitionImages.r2Key,
      position: competitionImages.position,
      channel: competitions.channel,
    })
    .from(competitionImages)
    .innerJoin(competitions, eq(competitions.id, competitionImages.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitionImages.id, imageId),
        eq(competitions.id, competitionId),
        buildPublicVisibilityCondition(),
      ),
    )
    .limit(1);
  return row ?? null;
};

export type PublicRepostPosterAt = {
  posterCount: number;
  // isFirst is true only for the poster stored at position 0, the one the share image shows.
  poster: { imageId: string; r2Key: string; isFirst: boolean } | null;
};

/**
 * The poster at one place, counted from 1 in the order of position, and how many posters there
 * are. A competition that is not publicly visible, or is hosted, has none. It reads nothing about
 * the viewer: a poster still needs a signed-in viewer.
 */
export const findPublicRepostPosterAt = async (
  competitionId: string,
  place: number,
  db: Database = getDb(),
): Promise<PublicRepostPosterAt> => {
  const rows = await db
    .select({
      imageId: competitionImages.id,
      r2Key: competitionImages.r2Key,
      position: competitionImages.position,
    })
    .from(competitionImages)
    .innerJoin(competitions, eq(competitions.id, competitionImages.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitions.id, competitionId),
        buildPublicVisibilityCondition(),
        ne(competitions.channel, "hosted"),
      ),
    )
    .orderBy(asc(competitionImages.position));

  const posterCount = rows.length;
  const row = rows[place - 1];
  if (!row) return { posterCount, poster: null };
  const { imageId, r2Key, position } = row;
  return { posterCount, poster: { imageId, r2Key, isFirst: position === 0 } };
};

/**
 * A short-lived address that shows one stored poster whole in a browser tab, with the type its
 * own bytes show, or null when storage is off or the object is not a readable JPEG, PNG or WebP.
 * It checks nothing about the viewer: call it only for a poster the viewer may see.
 */
export const signPosterViewAddress = async (poster: PublicPoster): Promise<string | null> => {
  if (!isR2Available()) return null;
  const contentType = await detectStoredPosterType(poster.r2Key);
  if (contentType === null) return null;
  const fileName = `poster-${poster.position + 1}.${REPOST_IMAGE_EXTENSIONS[contentType]}`;
  return generatePresignedGetUrl(poster.r2Key, POSTER_VIEW_URL_EXPIRY_SECONDS, {
    responseContentType: contentType,
    responseContentDisposition: buildContentDisposition("inline", fileName),
  });
};
