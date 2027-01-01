import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/competitions/competition-image-service");

import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { randomUUID } from "node:crypto";
import { asc, count, eq } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { MAX_REPOST_IMAGES } from "@/lib/reposts/repost-limits";
import { REPOST_IMAGE_EXTENSIONS, REPOST_IMAGE_RULES } from "@/lib/reposts/repost-image-rules";
import {
  assertHostMayEditHostedCompetition,
  assertPublicFieldsUnchangedByRemovedHost,
} from "@/server/competitions/competition-access";
import { getDb, type Database } from "@/server/db/client";
import { competitionImages, competitions } from "@/server/db/schema";
import { assertNoPendingHostCheck } from "@/server/host-trust/host-check-drafts";
import type { RepostEditor } from "@/server/reposts/repost-access";
import { invalidRepostValue, RepostError, withRefusalReason } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import {
  fieldLockedError,
  isLockedByContactRemoval,
  MANUAL_REPOST_AUDIT_ACTIONS,
  runManualRepostMutation,
  writeManualAuditRow,
} from "@/server/reposts/repost-manual-mutation";
import {
  assertActorFamilyMayReadRepost,
  editorOfReadingActor,
} from "@/server/reposts/repost-reading-access";
import {
  assertRepostNotTakenDown,
  REPOST_AUDIT_EVENTS,
  runStaffRepostMutation,
  writeAuditRow,
  type TransactionClient,
} from "@/server/reposts/repost-staff-mutation";
import {
  assertEditorMayEditRepost,
  assertRepostIsUnclaimedStaffRepost,
  assertWorkspaceNotSuspendedForEditor,
  loadRepost,
} from "@/server/reposts/repost-store";
import { KEY_TAIL_PATTERN, UPLOAD_URL_EXPIRY_SECONDS } from "@/server/reposts/repost-upload-key";
import {
  deleteObject,
  generatePresignedGetUrl,
  generatePresignedPutUrl,
  headObject,
  isR2Available,
} from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_POSTERS } from "@/server/storage/r2-key-prefixes";

const PREVIEW_URL_EXPIRY_SECONDS = 3600;
// The daily purge deletes a file no image row names from an hour past this age, so an attach and
// that purge never act on the same file.
export const ATTACHABLE_IMAGE_MAX_AGE_MS = 23 * 60 * 60 * 1000;

export type CompetitionImageUploadGrant = { uploadUrl: string; fileKey: string; expiresAt: Date };

export type CompetitionImageView = {
  id: string;
  position: number;
  // Null when storage is not configured, so a screen still lists the images it cannot show.
  previewUrl: string | null;
};

type ImageRow = typeof competitionImages.$inferSelect;

export const competitionImageKeyPrefix = (competitionId: string): string =>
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

const SENTENCES = REPOST_VALUE_WORDS.id;

const imageTypeError = (field: string): RepostError =>
  invalidRepostValue(field, SENTENCES.fixed.image_wrong_type, { reason: "image_wrong_type" });

const imageTooLargeError = (field: string): RepostError =>
  invalidRepostValue(field, SENTENCES.fixed.image_too_large, { reason: "image_too_large" });

const assertImageFileAllowed = (file: {
  contentType: unknown;
  sizeBytes: unknown;
}): { contentType: string; sizeBytes: number } => {
  const { contentType, sizeBytes } = file;
  const allowedTypes: readonly unknown[] = REPOST_IMAGE_RULES.mimeTypes;
  if (typeof contentType !== "string" || !allowedTypes.includes(contentType)) {
    throw imageTypeError("mimeType");
  }
  if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw invalidRepostValue("sizeBytes", SENTENCES.fixed.image_size_not_valid, {
      reason: "image_size_not_valid",
    });
  }
  if (sizeBytes > REPOST_IMAGE_RULES.maxBytes) {
    throw imageTooLargeError("sizeBytes");
  }
  return { contentType, sizeBytes };
};

const countImages = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<number> => {
  const [row] = await db
    .select({ total: count() })
    .from(competitionImages)
    .where(eq(competitionImages.competitionId, competitionId));
  return row?.total ?? 0;
};

export const selectImages = (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<ImageRow[]> =>
  db
    .select()
    .from(competitionImages)
    .where(eq(competitionImages.competitionId, competitionId))
    .orderBy(asc(competitionImages.position));

const previewUrlOf = async (r2Key: string): Promise<string | null> => {
  if (!isR2Available()) return null;
  return generatePresignedGetUrl(r2Key, PREVIEW_URL_EXPIRY_SECONDS);
};

const toImageView = async (row: ImageRow): Promise<CompetitionImageView> => ({
  id: row.id,
  position: row.position,
  previewUrl: await previewUrlOf(row.r2Key),
});

/** The images of one competition in order, each with a short-lived address to show it from. */
export const listCompetitionImages = async (
  competitionId: string,
  db: Pick<Database, "select"> = getDb(),
): Promise<CompetitionImageView[]> => {
  const rows = await selectImages(db, competitionId);
  return Promise.all(rows.map(toImageView));
};

export type CompetitionImageActor =
  | { kind: "staff"; userId: string }
  | { kind: "poster"; editor: RepostEditor }
  | { kind: "host"; userId: string };

// The poster set is what the public reads on a live competition, so a host whose trust staff removed
// leaves it as it is.
const assertRemovedHostLeavesPublishedPostersAlone = async (
  db: Database,
  userId: string,
  competition: { status: string },
): Promise<void> => {
  if (competition.status !== "published") return;
  await assertPublicFieldsUnchangedByRemovedHost(userId, ["images"], db);
};

// The checks that let an institution member hand out an upload grant for a hosted competition's
// images. A write runs them itself inside its transaction, after the row lock.
const assertHostMayChangeImages = async (
  db: Database,
  userId: string,
  competitionId: string,
): Promise<void> => {
  const { competition } = await assertHostMayEditHostedCompetition(db, userId, competitionId);
  await assertNoPendingHostCheck(db, competitionId);
  await assertRemovedHostLeavesPublishedPostersAlone(db, userId, competition);
};

const assertImagesNotLockedByContactRemoval = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<void> => {
  if (!(await isLockedByContactRemoval(db, competitionId))) return;
  throw withRefusalReason(fieldLockedError(["images"]), { reason: "field_staff_only" });
};

const assertMayUploadTo = async (
  actor: CompetitionImageActor,
  competitionId: string,
  db: Database,
): Promise<void> => {
  if (actor.kind === "host") {
    await assertHostMayChangeImages(db, actor.userId, competitionId);
    return;
  }
  const repost = await loadRepost(db, competitionId);
  if (actor.kind === "staff") assertRepostIsUnclaimedStaffRepost(repost);
  // Before the edit check, so another channel reads as not found whatever the account's edit right.
  await assertActorFamilyMayReadRepost(actor, repost, db);
  await assertEditorMayEditRepost(db, editorOfReadingActor(actor), repost);
  if (actor.kind === "poster") await assertWorkspaceNotSuspendedForEditor(db, repost);
  if (actor.kind === "poster") await assertImagesNotLockedByContactRemoval(db, competitionId);
  assertRepostNotTakenDown(repost);
};

/**
 * Presigns a direct-to-storage PUT for one image. It writes nothing: the key reaches the competition
 * only when the editor attaches it, so an abandoned upload points at nothing. The declared size is
 * signed into the address, so storage refuses a PUT of any other size.
 */
export const createCompetitionImageUploadGrant = async (
  actor: CompetitionImageActor,
  competitionId: string,
  file: { contentType: unknown; sizeBytes: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<CompetitionImageUploadGrant> => {
  await assertMayUploadTo(actor, competitionId, db);
  const { contentType, sizeBytes } = assertImageFileAllowed(file);
  if ((await countImages(db, competitionId)) >= MAX_REPOST_IMAGES) throw imageLimitError();
  if (!isR2Available()) throw storageUnavailableError();

  const extension = imageExtensionOf(contentType);
  const fileKey = `${competitionImageKeyPrefix(competitionId)}${randomUUID()}.${extension}`;
  const uploadUrl = await generatePresignedPutUrl(
    fileKey,
    contentType,
    UPLOAD_URL_EXPIRY_SECONDS,
    sizeBytes,
  );
  return {
    uploadUrl,
    fileKey,
    expiresAt: new Date(now.getTime() + UPLOAD_URL_EXPIRY_SECONDS * 1000),
  };
};

const assertKeyBelongsToCompetition = (competitionId: string, fileKey: unknown): string => {
  const prefix = competitionImageKeyPrefix(competitionId);
  if (typeof fileKey !== "string" || !fileKey.startsWith(prefix)) {
    throw invalidRepostValue("fileKey", "Gambar tidak cocok dengan lomba ini.");
  }
  if (!KEY_TAIL_PATTERN.test(fileKey.slice(prefix.length))) {
    throw invalidRepostValue("fileKey", "Gambar tidak cocok dengan lomba ini.");
  }
  return fileKey;
};

// A file with no storage time is one the daily purge keeps too.
const assertImageWasStoredRecently = (storedAt: Date | null): void => {
  if (!storedAt) return;
  if (Date.now() - storedAt.getTime() <= ATTACHABLE_IMAGE_MAX_AGE_MS) return;
  throw invalidRepostValue("fileKey", SENTENCES.fixed.image_upload_expired, {
    reason: "image_upload_expired",
  });
};

const assertObjectIsAnAllowedImage = async (fileKey: string): Promise<void> => {
  if (!isR2Available()) throw storageUnavailableError();
  const object = await headObject(fileKey);
  if (object === null) {
    throw invalidRepostValue("fileKey", SENTENCES.fixed.image_not_uploaded, {
      reason: "image_not_uploaded",
    });
  }
  assertImageWasStoredRecently(object.lastModified);
  if (object.sizeBytes > REPOST_IMAGE_RULES.maxBytes) {
    throw imageTooLargeError("fileKey");
  }
  const allowedTypes: readonly unknown[] = REPOST_IMAGE_RULES.mimeTypes;
  if (object.contentType !== null && !allowedTypes.includes(object.contentType)) {
    throw imageTypeError("fileKey");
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
    throw invalidRepostValue("fileKey", SENTENCES.fixed.image_already_attached, {
      reason: "image_already_attached",
    });
  }
  const [row] = await tx
    .insert(competitionImages)
    .values({ competitionId, r2Key: fileKey, position: existing.length })
    .returning();
  if (!row) throw new Error("Failed to attach the image");
  return row;
};

// The repost is null for a hosted competition, which has no repost row to hold a takedown.
type ImageMutation = { tx: TransactionClient; repost: RepostRow | null };

type ImageAuditEvent = keyof typeof REPOST_AUDIT_EVENTS & keyof typeof MANUAL_REPOST_AUDIT_ACTIONS;

type WriteImageAudit = (event: ImageAuditEvent, metadata: Record<string, unknown>) => Promise<void>;

// A hosted editor save writes no audit row, so a host mutation audits nothing.
const writeNoImageAudit: WriteImageAudit = async () => undefined;

// The access check runs before the lock so an account that is no member of the workspace never takes
// it. The competitions row is then locked whatever its status, so two image writes on one competition
// queue instead of reading the same list and writing the same position, and the checks run again on
// the locked row.
const runHostImageMutation = <T>(
  userId: string,
  competitionId: string,
  db: Database,
  mutate: (mutation: ImageMutation, writeAudit: WriteImageAudit) => Promise<T>,
): Promise<T> =>
  db.transaction(async (tx) => {
    await assertHostMayEditHostedCompetition(tx, userId, competitionId);
    await tx
      .select({ id: competitions.id })
      .from(competitions)
      .where(eq(competitions.id, competitionId))
      .for("no key update");
    await assertHostMayChangeImages(tx, userId, competitionId);
    return mutate({ tx, repost: null }, writeNoImageAudit);
  });

// Staff writes run under the platform_ops runner and audit to the operator log. A poster's writes run
// under the manual runner and audit to the workspace log. A host's writes run under the hosted runner
// and audit nothing. The image rules are the same for all three.
const runImageMutation = <T>(
  actor: CompetitionImageActor,
  competitionId: string,
  db: Database,
  mutate: (mutation: ImageMutation, writeAudit: WriteImageAudit) => Promise<T>,
): Promise<T> => {
  if (actor.kind === "host") {
    return runHostImageMutation(actor.userId, competitionId, db, mutate);
  }
  if (actor.kind === "staff") {
    return runStaffRepostMutation(actor.userId, competitionId, db, (context) =>
      mutate(context, (event, metadata) =>
        writeAuditRow(context, REPOST_AUDIT_EVENTS[event], { metadata }),
      ),
    );
  }
  return runManualRepostMutation(actor.editor, competitionId, db, async (mutation) => {
    await assertImagesNotLockedByContactRemoval(mutation.tx, mutation.repost.id);
    return mutate(mutation, (event, metadata) =>
      writeManualAuditRow(mutation, MANUAL_REPOST_AUDIT_ACTIONS[event], metadata),
    );
  });
};

const assertMayChange = (mutation: ImageMutation): void => {
  if (mutation.repost !== null) assertRepostNotTakenDown(mutation.repost);
};

/** Attaches an uploaded object as the last image, after its key, age, size and type have been checked. */
export const attachCompetitionImage = async (
  actor: CompetitionImageActor,
  competitionId: string,
  fileKeyInput: unknown,
  db: Database = getDb(),
): Promise<CompetitionImageView> => {
  const fileKey = assertKeyBelongsToCompetition(competitionId, fileKeyInput);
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
  await tx.delete(competitionImages).where(eq(competitionImages.competitionId, competitionId));
  if (ordered.length === 0) return [];
  return tx
    .insert(competitionImages)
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

// A failed delete leaves an unreferenced object for the daily purge of unused poster images, and
// never undoes the removal that already committed.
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
export const removeCompetitionImage = async (
  actor: CompetitionImageActor,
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
  const refusal = invalidRepostValue("imageIds", SENTENCES.fixed.image_order_mismatch, {
    reason: "image_order_mismatch",
  });
  if (!Array.isArray(imageIds) || imageIds.length !== images.length) throw refusal;
  const byId = new Map(images.map((image) => [image.id, image]));
  const ordered = imageIds.map((id) => byId.get(String(id)));
  const hasUnknownId = ordered.some((image) => image === undefined);
  if (hasUnknownId || new Set(imageIds).size !== images.length) throw refusal;
  return ordered as ImageRow[];
};

/** Stores the full order of the images as given. The list must name every image once. */
export const reorderCompetitionImages = async (
  actor: CompetitionImageActor,
  competitionId: string,
  imageIds: unknown,
  db: Database = getDb(),
): Promise<CompetitionImageView[]> => {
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
