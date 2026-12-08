import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-share-image");

import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import { competitionImages, competitions, institutions } from "@/server/db/schema";
import {
  MAX_STORED_IMAGE_INPUT_PIXELS,
  readStoredPosterBytes,
} from "@/server/reposts/repost-stored-image";
import { isR2Available } from "@/server/storage/r2.client";

const SHARE_IMAGE_WIDTH_PX = 1200;
const SHARE_IMAGE_JPEG_QUALITY = 85;

// The first poster of a competition that its public page would show, so a taken-down, deleted,
// unpublished or suspended competition has none to share. The image id must be the first poster's,
// so the address of a removed or reordered poster stops answering.
const findFirstPosterKey = async (
  db: Database,
  competitionId: string,
  imageId: string,
): Promise<string | null> => {
  const [row] = await db
    .select({ r2Key: competitionImages.r2Key })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(competitionImages, eq(competitionImages.competitionId, competitions.id))
    .where(
      and(
        eq(competitions.id, competitionId),
        eq(competitionImages.id, imageId),
        eq(competitionImages.position, 0),
        buildPublicVisibilityCondition(),
      ),
    )
    .limit(1);
  return row?.r2Key ?? null;
};

// Null when sharp cannot decode the bytes or the image is over the pixel limit. The stored poster
// is never touched.
const shrinkToShareJpeg = async (bytes: Uint8Array): Promise<Buffer | null> => {
  try {
    return await sharp(bytes, { limitInputPixels: MAX_STORED_IMAGE_INPUT_PIXELS })
      .rotate()
      .resize({ width: SHARE_IMAGE_WIDTH_PX, withoutEnlargement: true })
      .jpeg({ quality: SHARE_IMAGE_JPEG_QUALITY })
      .toBuffer();
  } catch {
    return null;
  }
};

/**
 * The first poster of a publicly visible competition as a JPEG at most 1200 px wide, or null when
 * the image is not that competition's first poster, the competition is not visible, or its stored
 * poster is not a JPEG, PNG or WebP, is over the pixel limit, or cannot be read or decoded.
 */
export const readPublicShareImage = async (
  competitionId: string,
  imageId: string,
  db: Database = getDb(),
): Promise<Buffer | null> => {
  const r2Key = await findFirstPosterKey(db, competitionId, imageId);
  if (r2Key === null) return null;
  if (!isR2Available()) return null;
  const bytes = await readStoredPosterBytes(r2Key);
  if (bytes === null) return null;
  return shrinkToShareJpeg(bytes);
};
