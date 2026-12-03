import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-image-service");

import { randomUUID } from "node:crypto";
import { asc, count, eq } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { MAX_REPOST_IMAGES } from "@/lib/reposts/repost-limits";
import { REPOST_IMAGE_EXTENSIONS, REPOST_IMAGE_RULES } from "@/lib/reposts/repost-image-rules";
import { getDb, type Database } from "@/server/db/client";
import { competitionRepostImages } from "@/server/db/schema";
import type { RepostEditor } from "@/server/reposts/repost-access";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import {
  fieldLockedError,
  isLockedByContactRemoval,
  MANUAL_REPOST_AUDIT_ACTIONS,
  runManualRepostMutation,
  writeManualAuditRow,
} from "@/server/reposts/repost-manual-mutation";
import {
  assertRepostNotTakenDown,
  REPOST_AUDIT_EVENTS,
  runStaffRepostMutation,
  writeAuditRow,
  type TransactionClient,
} from "@/server/reposts/repost-staff-mutation";
import { assertEditorMayEditRepost, loadRepost } from "@/server/reposts/repost-store";
import {
  deleteObject,
  generatePresignedGetUrl,
  generatePresignedPutUrl,
  headObject,
  isR2Available,
} from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_POSTERS } from "@/server/storage/r2-key-prefixes";

const UPLOAD_URL_EXPIRY_SECONDS = 300;
const PREVIEW_URL_EXPIRY_SECONDS = 3600;
// What the schema's key check accepts after the repost's own folder.
const KEY_TAIL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export type RepostImageUploadGrant = { uploadUrl: string; fileKey: string; expiresAt: Date };

export type RepostImageView = {
  id: string;
  position: number;
  // Null when storage is not configured, so a screen still lists the images it cannot show.
  previewUrl: string | null;
};

type ImageRow = typeof competitionRepostImages.$inferSelect;

export const repostImageKeyPrefix = (competitionId: string): string =>
  R2_PREFIX_REPOST_POSTERS.replace("{competitionId}", competitionId);

export const storageUnavailableError = (): RepostError =>
  new RepostError(
    "repost_storage_unavailable",
    503,
    "Unggahan gambar sedang tidak tersedia. Coba lagi nanti.",
  );

const imageLimitError = (): RepostError =>
  new RepostError("repost_image_limit", 409, `Maksimal ${MAX_REPOST_IMAGES} gambar per lomba.`);

const imageNotFoundError = (): RepostError =>
  new RepostError("repost_image_not_found", 404, "Gambar tidak ditemukan.");

const imageExtensionOf = (contentType: string): string | undefined =>
  (REPOST_IMAGE_EXTENSIONS as Record<string, string>)[contentType];

const assertImageFileAllowed = (file: { contentType: unknown; sizeBytes: unknown }): string => {
  const { contentType, sizeBytes } = file;
  const allowedTypes: readonly unknown[] = REPOST_IMAGE_RULES.mimeTypes;
  if (typeof contentType !== "string" || !allowedTypes.includes(contentType)) {
    throw invalidRepostValue("mimeType", "Gambar harus berupa JPEG, PNG, atau WebP.");
  }
  if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw invalidRepostValue("sizeBytes", "Ukuran gambar tidak valid.");
  }
  if (sizeBytes > REPOST_IMAGE_RULES.maxBytes) {
    throw invalidRepostValue("sizeBytes", "Ukuran gambar melebihi 8 MB.");
  }
  return contentType;
};

const countImages = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<number> => {
  const [row] = await db
    .select({ total: count() })
    .from(competitionRepostImages)
    .where(eq(competitionRepostImages.competitionId, competitionId));
  return row?.total ?? 0;
};

export const selectImages = (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<ImageRow[]> =>
  db
    .select()
    .from(competitionRepostImages)
    .where(eq(competitionRepostImages.competitionId, competitionId))
    .orderBy(asc(competitionRepostImages.position));

const previewUrlOf = async (r2Key: string): Promise<string | null> => {
  if (!isR2Available()) return null;
  return generatePresignedGetUrl(r2Key, PREVIEW_URL_EXPIRY_SECONDS);
};

const toImageView = async (row: ImageRow): Promise<RepostImageView> => ({
  id: row.id,
  position: row.position,
  previewUrl: await previewUrlOf(row.r2Key),
});

/** The images of one repost in order, each with a short-lived address to show it from. */
export const listRepostImages = async (
  competitionId: string,
  db: Pick<Database, "select"> = getDb(),
): Promise<RepostImageView[]> => {
  const rows = await selectImages(db, competitionId);
  return Promise.all(rows.map(toImageView));
};

/**
 * Presigns a direct-to-storage PUT for one image. It writes nothing: the key reaches the repost only
 * when the editor attaches it, so an abandoned upload points at nothing. The size is declared by the
 * client and bounds what a well-behaved client sends, not what the bucket receives, which is why the
 * attach reads the stored object again.
 */
export const createRepostImageUploadGrant = async (
  editor: RepostEditor,
  competitionId: string,
  file: { contentType: unknown; sizeBytes: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<RepostImageUploadGrant> => {
  const repost = await loadRepost(db, competitionId);
  await assertEditorMayEditRepost(db, editor, repost);
  assertRepostNotTakenDown(repost);
  const contentType = assertImageFileAllowed(file);
  if ((await countImages(db, competitionId)) >= MAX_REPOST_IMAGES) throw imageLimitError();
  if (!isR2Available()) throw storageUnavailableError();

  const extension = imageExtensionOf(contentType);
  const fileKey = `${repostImageKeyPrefix(competitionId)}${randomUUID()}.${extension}`;
  const uploadUrl = await generatePresignedPutUrl(fileKey, contentType, UPLOAD_URL_EXPIRY_SECONDS);
  return {
    uploadUrl,
    fileKey,
    expiresAt: new Date(now.getTime() + UPLOAD_URL_EXPIRY_SECONDS * 1000),
  };
};

const assertKeyBelongsToRepost = (competitionId: string, fileKey: unknown): string => {
  const prefix = repostImageKeyPrefix(competitionId);
  if (typeof fileKey !== "string" || !fileKey.startsWith(prefix)) {
    throw invalidRepostValue("fileKey", "Gambar tidak cocok dengan repost ini.");
  }
  if (!KEY_TAIL_PATTERN.test(fileKey.slice(prefix.length))) {
    throw invalidRepostValue("fileKey", "Gambar tidak cocok dengan repost ini.");
  }
  return fileKey;
};

const assertObjectIsAnAllowedImage = async (fileKey: string): Promise<void> => {
  if (!isR2Available()) throw storageUnavailableError();
  const object = await headObject(fileKey);
  if (object === null) throw invalidRepostValue("fileKey", "Gambar belum selesai diunggah.");
  if (object.sizeBytes > REPOST_IMAGE_RULES.maxBytes) {
    throw invalidRepostValue("fileKey", "Ukuran gambar melebihi 8 MB.");
  }
  const allowedTypes: readonly unknown[] = REPOST_IMAGE_RULES.mimeTypes;
  if (object.contentType !== null && !allowedTypes.includes(object.contentType)) {
    throw invalidRepostValue("fileKey", "Gambar harus berupa JPEG, PNG, atau WebP.");
  }
};

const insertImageAtEnd = async (
  tx: TransactionClient,
  competitionId: string,
  fileKey: string,
): Promise<ImageRow> => {
  const existing = await selectImages(tx, competitionId);
  if (existing.length >= MAX_REPOST_IMAGES) throw imageLimitError();
  if (existing.some((image) => image.r2Key === fileKey)) {
    throw invalidRepostValue("fileKey", "Gambar ini sudah dilampirkan.");
  }
  const [row] = await tx
    .insert(competitionRepostImages)
    .values({ competitionId, r2Key: fileKey, position: existing.length })
    .returning();
  if (!row) throw new Error("Failed to attach the image");
  return row;
};

export type RepostImageActor =
  | { kind: "staff"; userId: string }
  | { kind: "poster"; editor: RepostEditor };

type ImageMutation = { tx: TransactionClient; repost: RepostRow };

type ImageAuditEvent = keyof typeof REPOST_AUDIT_EVENTS & keyof typeof MANUAL_REPOST_AUDIT_ACTIONS;

// Staff writes run under the platform_ops runner and audit to the operator log. A poster's writes run
// under the manual runner and audit to the workspace log. The image rules are the same for both.
const runImageMutation = <T>(
  actor: RepostImageActor,
  competitionId: string,
  db: Database,
  mutate: (
    mutation: ImageMutation,
    writeAudit: (event: ImageAuditEvent, metadata: Record<string, unknown>) => Promise<void>,
  ) => Promise<T>,
): Promise<T> => {
  if (actor.kind === "staff") {
    return runStaffRepostMutation(actor.userId, competitionId, db, (context) =>
      mutate(context, (event, metadata) =>
        writeAuditRow(context, REPOST_AUDIT_EVENTS[event], { metadata }),
      ),
    );
  }
  return runManualRepostMutation(actor.editor, competitionId, db, async (mutation) => {
    if (await isLockedByContactRemoval(mutation.tx, mutation.repost.id)) {
      throw fieldLockedError(["images"]);
    }
    return mutate(mutation, (event, metadata) =>
      writeManualAuditRow(mutation, MANUAL_REPOST_AUDIT_ACTIONS[event], metadata),
    );
  });
};

const assertMayChange = (mutation: ImageMutation): void =>
  assertRepostNotTakenDown(mutation.repost);

/** Attaches an uploaded object as the last image, after its key, size and type have been checked. */
export const attachRepostImage = async (
  actor: RepostImageActor,
  competitionId: string,
  fileKeyInput: unknown,
  db: Database = getDb(),
): Promise<RepostImageView> => {
  const fileKey = assertKeyBelongsToRepost(competitionId, fileKeyInput);
  await assertObjectIsAnAllowedImage(fileKey);

  const image = await runImageMutation(actor, competitionId, db, async (mutation, writeAudit) => {
    assertMayChange(mutation);
    const row = await insertImageAtEnd(mutation.tx, competitionId, fileKey);
    await writeAudit("imageAttached", { imageId: row.id, position: row.position });
    return row;
  });
  return toImageView(image);
};

// A unique index on (competition, position) cannot move two rows past each other in place, so the
// list is written again in its new order under the same ids and keys.
export const rewriteImagesInOrder = async (
  tx: TransactionClient,
  competitionId: string,
  ordered: readonly ImageRow[],
): Promise<ImageRow[]> => {
  await tx
    .delete(competitionRepostImages)
    .where(eq(competitionRepostImages.competitionId, competitionId));
  if (ordered.length === 0) return [];
  return tx
    .insert(competitionRepostImages)
    .values(
      ordered.map((image, position) => ({
        id: image.id,
        competitionId,
        r2Key: image.r2Key,
        position,
        createdAt: image.createdAt,
      })),
    )
    .returning();
};

// A failed delete leaves an unreferenced object for the sweep of orphaned uploads, and never undoes
// the removal that already committed.
export const deleteObjectAfterCommit = async (
  competitionId: string,
  r2Key: string,
): Promise<void> => {
  if (!isR2Available()) return;
  try {
    await deleteObject(r2Key);
  } catch (error) {
    logger.error("repost.image.object-delete-failed", {
      competitionId,
      r2Key,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};

/** Removes one image, closes the gap in the order, and deletes the stored object once committed. */
export const removeRepostImage = async (
  actor: RepostImageActor,
  competitionId: string,
  imageId: string,
  db: Database = getDb(),
): Promise<void> => {
  const removedKey = await runImageMutation(
    actor,
    competitionId,
    db,
    async (mutation, writeAudit) => {
      assertMayChange(mutation);
      const images = await selectImages(mutation.tx, competitionId);
      const removed = images.find((image) => image.id === imageId);
      if (!removed) throw imageNotFoundError();
      await rewriteImagesInOrder(
        mutation.tx,
        competitionId,
        images.filter((image) => image.id !== imageId),
      );
      await writeAudit("imageRemoved", { imageId, position: removed.position });
      return removed.r2Key;
    },
  );
  await deleteObjectAfterCommit(competitionId, removedKey);
};

const parseImageOrder = (imageIds: unknown, images: readonly ImageRow[]): ImageRow[] => {
  const refusal = invalidRepostValue(
    "imageIds",
    "Urutan gambar tidak cocok dengan gambar yang ada.",
  );
  if (!Array.isArray(imageIds) || imageIds.length !== images.length) throw refusal;
  const byId = new Map(images.map((image) => [image.id, image]));
  const ordered = imageIds.map((id) => byId.get(String(id)));
  const hasUnknownId = ordered.some((image) => image === undefined);
  if (hasUnknownId || new Set(imageIds).size !== images.length) throw refusal;
  return ordered as ImageRow[];
};

/** Stores the full order of the images as given. The list must name every image once. */
export const reorderRepostImages = async (
  actor: RepostImageActor,
  competitionId: string,
  imageIds: unknown,
  db: Database = getDb(),
): Promise<RepostImageView[]> => {
  const reordered = await runImageMutation(
    actor,
    competitionId,
    db,
    async (mutation, writeAudit) => {
      assertMayChange(mutation);
      const images = await selectImages(mutation.tx, competitionId);
      const ordered = parseImageOrder(imageIds, images);
      const written = await rewriteImagesInOrder(mutation.tx, competitionId, ordered);
      await writeAudit("imagesReordered", { imageIds: ordered.map((image) => image.id) });
      return written;
    },
  );
  return Promise.all(reordered.map(toImageView));
};
