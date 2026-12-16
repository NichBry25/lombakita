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

// The blurred poster carries no more detail than a copy that fits this box, which keeps the colours
// of a poster and loses its print and codes. Only print with a handful of characters across the
// whole poster can still be made out.
const BLURRED_POSTER_DETAIL_BOX_PX = { width: 16, height: 20 };
// The box the enlarged copy fits, so a very tall or very wide poster cannot ask for a huge picture.
const BLURRED_POSTER_BOX_PX = { width: 1200, height: 2400 };
const BLURRED_POSTER_JPEG_QUALITY = 70;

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

// Null when sharp cannot decode the bytes or the image is over the pixel limit. The poster is
// shrunk to the detail box first, so the enlarged copy can only spread what that small copy holds.
const blurToJpeg = async (bytes: Uint8Array): Promise<Buffer | null> => {
  try {
    const smallCopy = await sharp(bytes, { limitInputPixels: MAX_STORED_IMAGE_INPUT_PIXELS })
      .rotate()
      .resize({ ...BLURRED_POSTER_DETAIL_BOX_PX, fit: "inside" })
      .png()
      .toBuffer();
    return await sharp(smallCopy)
      .resize({ ...BLURRED_POSTER_BOX_PX, fit: "inside", kernel: "cubic" })
      .jpeg({ quality: BLURRED_POSTER_JPEG_QUALITY })
      .toBuffer();
  } catch {
    return null;
  }
};

const readPublicFirstPosterBytes = async (
  competitionId: string,
  imageId: string,
  db: Database,
): Promise<Uint8Array | null> => {
  const r2Key = await findFirstPosterKey(db, competitionId, imageId);
  if (r2Key === null) return null;
  if (!isR2Available()) return null;
  return readStoredPosterBytes(r2Key);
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
  const bytes = await readPublicFirstPosterBytes(competitionId, imageId, db);
  if (bytes === null) return null;
  return shrinkToShareJpeg(bytes);
};

/**
 * The first poster of a publicly visible competition as a JPEG too blurred to read its print, for
 * a visitor who is not signed in. Null in every case readPublicShareImage answers null.
 */
export const readPublicBlurredPoster = async (
  competitionId: string,
  imageId: string,
  db: Database = getDb(),
): Promise<Buffer | null> => {
  const bytes = await readPublicFirstPosterBytes(competitionId, imageId, db);
  if (bytes === null) return null;
  return blurToJpeg(bytes);
};
