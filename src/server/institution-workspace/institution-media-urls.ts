import { eq } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { getDb, type Database } from "@/server/db/client";
import { institutions } from "@/server/db/schema";
import { generatePresignedGetUrl, isR2Available } from "@/server/storage/r2.client";

// Turning stored object keys into displayable URLs. Kept apart from institution-media-service so read
// paths can use it without importing the write path (which depends on institution-service and would
// form a cycle).

const READ_URL_EXPIRY_SECONDS = 3600;

// Returns null when there is no key or R2 is unavailable, so callers degrade to a placeholder
// rather than a 500 — matching resolveProfileFileUrl.
export const resolveInstitutionMediaUrl = async (key: string | null): Promise<string | null> => {
  if (!key || !isR2Available()) {
    return null;
  }
  try {
    return await generatePresignedGetUrl(key, READ_URL_EXPIRY_SECONDS);
  } catch (error) {
    logger.warn("institution.media.read-url.failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
};

// Resolves both display URLs of an institution in one step, from the logo and banner keys it stores.
export const resolveInstitutionMediaUrls = async (institution: {
  logoR2Key: string | null;
  bannerR2Key: string | null;
}): Promise<{ logoUrl: string | null; bannerUrl: string | null }> => {
  const [logoUrl, bannerUrl] = await Promise.all([
    resolveInstitutionMediaUrl(institution.logoR2Key),
    resolveInstitutionMediaUrl(institution.bannerR2Key),
  ]);
  return { logoUrl, bannerUrl };
};

// The display URL of one institution's logo, read by the id that the caller's membership check
// resolved. Null when the institution has no logo or R2 is unavailable.
export const resolveInstitutionLogoUrl = async (
  institutionId: string,
  db: Database = getDb(),
): Promise<string | null> => {
  const [row] = await db
    .select({ logoR2Key: institutions.logoR2Key })
    .from(institutions)
    .where(eq(institutions.id, institutionId))
    .limit(1);
  return resolveInstitutionMediaUrl(row?.logoR2Key ?? null);
};
