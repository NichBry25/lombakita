import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-reading-document");

import { randomUUID } from "node:crypto";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { logger } from "@/lib/logger";
import { READING_DOCUMENT_RULES } from "@/lib/reposts/repost-reading-document-rules";
import { getDb, type Database } from "@/server/db/client";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";
import {
  assertActorFamilyMayReadRepost,
  editorOfReadingActor,
  type RepostReadingActor,
} from "@/server/reposts/repost-reading-access";
import { assertRepostNotTakenDown } from "@/server/reposts/repost-staff-mutation";
import {
  assertEditorMayEditRepost,
  assertRepostIsUnclaimedStaffRepost,
  assertWorkspaceNotSuspendedForEditor,
  loadRepost,
} from "@/server/reposts/repost-store";
import { KEY_TAIL_PATTERN, UPLOAD_URL_EXPIRY_SECONDS } from "@/server/reposts/repost-upload-key";
import {
  deleteObject,
  generatePresignedPutUrl,
  headObject,
  isR2Available,
  readObjectHead,
} from "@/server/storage/r2.client";
import { R2_PREFIX_REPOST_READING_DOCUMENTS } from "@/server/storage/r2-key-prefixes";
import { extractDocumentText } from "@/server/user-profile/document-text-extraction";

export type ReadingDocumentUploadGrant = { uploadUrl: string; fileKey: string; expiresAt: Date };

export const readingDocumentKeyPrefix = (competitionId: string): string =>
  R2_PREFIX_REPOST_READING_DOCUMENTS.replace("{competitionId}", competitionId);

const documentStorageUnavailableError = (): RepostError =>
  new RepostError(
    "repost_storage_unavailable",
    503,
    "Unggahan dokumen sedang tidak tersedia. Coba lagi nanti.",
  );

const SENTENCES = REPOST_VALUE_WORDS.id;

const documentTooLargeError = (field: string): RepostError =>
  invalidRepostValue(field, SENTENCES.fixed.document_too_large, { reason: "document_too_large" });

const assertDocumentFileAllowed = (file: {
  contentType: unknown;
  sizeBytes: unknown;
}): { contentType: string; sizeBytes: number } => {
  const { contentType, sizeBytes } = file;
  const allowedTypes = Object.keys(READING_DOCUMENT_RULES.extensions);
  if (typeof contentType !== "string" || !allowedTypes.includes(contentType)) {
    throw invalidRepostValue("mimeType", SENTENCES.fixed.reading_document_wrong_type, {
      reason: "reading_document_wrong_type",
    });
  }
  if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw invalidRepostValue("sizeBytes", SENTENCES.fixed.document_size_not_valid, {
      reason: "document_size_not_valid",
    });
  }
  if (sizeBytes > READING_DOCUMENT_RULES.maxBytes) {
    throw documentTooLargeError("sizeBytes");
  }
  return { contentType, sizeBytes };
};

/**
 * Presigns a direct-to-storage PUT for the one document the reader may be handed. It checks only the
 * file and the storage: the caller has already checked who may upload. It writes nothing to the
 * database, because the object is read once by the reading and deleted right after.
 */
export const presignReadingDocumentUpload = async (
  competitionId: string,
  file: { contentType: unknown; sizeBytes: unknown },
  now: Date,
): Promise<ReadingDocumentUploadGrant> => {
  const { contentType, sizeBytes } = assertDocumentFileAllowed(file);
  if (!isR2Available()) throw documentStorageUnavailableError();

  const extension = READING_DOCUMENT_RULES.extensions[contentType];
  const fileKey = `${readingDocumentKeyPrefix(competitionId)}${randomUUID()}.${extension}`;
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

export const createReadingDocumentUploadGrant = async (
  actor: RepostReadingActor,
  competitionId: string,
  file: { contentType: unknown; sizeBytes: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<ReadingDocumentUploadGrant> => {
  const repost = await loadRepost(db, competitionId);
  if (actor.kind === "staff") assertRepostIsUnclaimedStaffRepost(repost);
  // Before the edit check, so another channel reads as not found whatever the account's edit right.
  await assertActorFamilyMayReadRepost(actor, repost, db);
  await assertEditorMayEditRepost(db, editorOfReadingActor(actor), repost);
  if (actor.kind === "poster") await assertWorkspaceNotSuspendedForEditor(db, repost);
  assertRepostNotTakenDown(repost);
  return presignReadingDocumentUpload(competitionId, file, now);
};

/** The key as given, once it is shown to sit in this competition's own folder. Only such a key is ever read or deleted. */
export const assertReadingDocumentKeyBelongsToCompetition = (
  competitionId: string,
  fileKey: string,
): string => {
  const prefix = readingDocumentKeyPrefix(competitionId);
  if (!fileKey.startsWith(prefix) || !KEY_TAIL_PATTERN.test(fileKey.slice(prefix.length))) {
    throw invalidRepostValue("documentKey", "Dokumen tidak cocok dengan repost ini.");
  }
  return fileKey;
};

// Null when storage holds no object under the key.
const readStoredDocumentText = async (fileKey: string, userId: string): Promise<string | null> => {
  if (!isR2Available()) throw documentStorageUnavailableError();
  const stored = await headObject(fileKey);
  if (stored === null) return null;
  if (stored.sizeBytes > READING_DOCUMENT_RULES.maxBytes) {
    throw documentTooLargeError("documentKey");
  }
  const bytes = await readObjectHead(fileKey, READING_DOCUMENT_RULES.maxBytes);
  return extractDocumentText(bytes, userId);
};

/** The text of the stored document, empty when it holds none the reader can use. */
export const readReadingDocumentText = async (fileKey: string, userId: string): Promise<string> => {
  const text = await readStoredDocumentText(fileKey, userId);
  if (text === null) {
    throw invalidRepostValue("documentKey", SENTENCES.fixed.document_not_uploaded, {
      reason: "document_not_uploaded",
    });
  }
  return text;
};

/** The text of a saved guidebook file, empty also when the file is not in storage. */
export const readGuidebookText = async (fileKey: string, userId: string): Promise<string> => {
  const text = await readStoredDocumentText(fileKey, userId);
  return text ?? "";
};

// A failed delete leaves the object in the bucket, so the log line names its key for whoever
// removes it by hand.
export const deleteReadingDocument = async (
  competitionId: string,
  fileKey: string,
): Promise<void> => {
  try {
    await deleteObject(fileKey);
  } catch (error) {
    logger.error("repost.reading.document-delete-failed", {
      competitionId,
      fileKey,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
