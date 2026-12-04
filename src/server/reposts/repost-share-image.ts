import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-share-image");

import { and, asc, eq, ne } from "drizzle-orm";
import sharp from "sharp";
import { REPOST_IMAGE_RULES } from "@/lib/reposts/repost-image-rules";
import { buildPublicVisibilityCondition } from "@/server/competitions/competition-public-service";
import { getDb, type Database } from "@/server/db/client";
import { competitionRepostImages, competitions, institutions } from "@/server/db/schema";
import { headObject, isR2Available, readObjectHead } from "@/server/storage/r2.client";

const SHARE_IMAGE_WIDTH_PX = 1200;
const SHARE_IMAGE_JPEG_QUALITY = 85;

// The first poster of a repost that the public page of the competition would show, so a taken-down,
// deleted, unpublished or suspended repost has none to share.
const findFirstPosterKey = async (db: Database, competitionId: string): Promise<string | null> => {
  const [row] = await db
    .select({ r2Key: competitionRepostImages.r2Key })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .innerJoin(competitionRepostImages, eq(competitionRepostImages.competitionId, competitions.id))
    .where(
      and(
        eq(competitions.id, competitionId),
        ne(competitions.channel, "hosted"),
        buildPublicVisibilityCondition(),
      ),
    )
    .orderBy(asc(competitionRepostImages.position))
    .limit(1);
  return row?.r2Key ?? null;
};

const readStoredPoster = async (r2Key: string): Promise<Uint8Array | null> => {
  if (!isR2Available()) return null;
  const stored = await headObject(r2Key);
  if (stored === null || stored.sizeBytes <= 0 || stored.sizeBytes > REPOST_IMAGE_RULES.maxBytes) {
    return null;
  }
  return readObjectHead(r2Key, REPOST_IMAGE_RULES.maxBytes);
};

// Null when sharp cannot decode the bytes. The stored poster is never touched.
const shrinkToShareJpeg = async (bytes: Uint8Array): Promise<Buffer | null> => {
  try {
    return await sharp(bytes)
      .rotate()
      .resize({ width: SHARE_IMAGE_WIDTH_PX, withoutEnlargement: true })
      .jpeg({ quality: SHARE_IMAGE_JPEG_QUALITY })
      .toBuffer();
  } catch {
    return null;
  }
};

/**
 * The first poster of a publicly visible repost as a JPEG at most 1200 px wide, or null when the
 * repost is not visible, has no poster, or its stored poster cannot be read or decoded.
 */
export const readPublicRepostShareImage = async (
  competitionId: string,
  db: Database = getDb(),
): Promise<Buffer | null> => {
  const r2Key = await findFirstPosterKey(db, competitionId);
  if (r2Key === null) return null;
  const bytes = await readStoredPoster(r2Key);
  if (bytes === null || bytes.length === 0) return null;
  return shrinkToShareJpeg(bytes);
};
