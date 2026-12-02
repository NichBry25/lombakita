import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-poster-service");

import { randomUUID } from "node:crypto";
import { getDb, type Database } from "@/server/db/client";
import { REPOST_POSTER_RULES } from "@/lib/reposts/repost-poster-rules";
import type { RepostEditor } from "@/server/reposts/repost-access";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import { assertEditorMayEditRepost, loadRepost } from "@/server/reposts/repost-store";
import { generatePresignedPutUrl, isR2Available } from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_POSTERS } from "@/server/storage/r2-key-prefixes";

const UPLOAD_URL_EXPIRY_SECONDS = 300;

export type RepostPosterUploadGrant = { uploadUrl: string; fileKey: string; expiresAt: Date };

export const repostPosterKeyPrefix = (competitionId: string): string =>
  R2_PREFIX_REPOST_POSTERS.replace("{competitionId}", competitionId);

const assertPosterFileAllowed = (file: { contentType: unknown; sizeBytes: unknown }): string => {
  const { contentType, sizeBytes } = file;
  const allowedTypes: readonly unknown[] = REPOST_POSTER_RULES.mimeTypes;
  if (typeof contentType !== "string" || !allowedTypes.includes(contentType)) {
    throw invalidRepostValue("mimeType", "Poster harus berupa gambar JPEG, PNG, atau WebP.");
  }
  if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw invalidRepostValue("sizeBytes", "Ukuran poster tidak valid.");
  }
  if (sizeBytes > REPOST_POSTER_RULES.maxBytes) {
    throw invalidRepostValue("sizeBytes", "Ukuran poster melebihi 8 MB.");
  }
  return contentType;
};

/**
 * Presigns a direct-to-storage PUT for a poster. It writes nothing: the key reaches the repost
 * only when the editor saves it, so an abandoned upload points at nothing. The size is declared by
 * the client and bounds what a well-behaved client sends, not what the bucket receives.
 */
export const createRepostPosterUploadGrant = async (
  editor: RepostEditor,
  competitionId: string,
  file: { contentType: unknown; sizeBytes: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostPosterUploadGrant> => {
  const repost = await loadRepost(db, competitionId);
  await assertEditorMayEditRepost(db, editor, repost);
  const contentType = assertPosterFileAllowed(file);

  if (!isR2Available()) {
    throw new RepostError(
      "repost_storage_unavailable",
      503,
      "Unggahan poster sedang tidak tersedia. Coba lagi nanti.",
    );
  }

  const fileKey = `${repostPosterKeyPrefix(competitionId)}${randomUUID()}`;
  const uploadUrl = await generatePresignedPutUrl(fileKey, contentType, UPLOAD_URL_EXPIRY_SECONDS);
  return {
    uploadUrl,
    fileKey,
    expiresAt: new Date(now.getTime() + UPLOAD_URL_EXPIRY_SECONDS * 1000),
  };
};
