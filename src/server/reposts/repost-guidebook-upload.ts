import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/reposts/repost-guidebook-upload");

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { REPOST_VALUE_WORDS } from "@/lib/language/words/repost-value-words";
import { READING_DOCUMENT_RULES } from "@/lib/reposts/repost-reading-document-rules";
import { getDb, type Database } from "@/server/db/client";
import { repostGuidebookFiles } from "@/server/db/schema";
import { invalidRepostValue, RepostError, withRefusalReason } from "@/server/reposts/repost-error";
import type { RepostRow } from "@/server/reposts/repost-fields";
import { guidebookKeyPrefix } from "@/server/reposts/repost-guidebook-store";
import { hasLineBreakOrControlCharacter } from "@/server/reposts/repost-link-key";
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
  type RepostReadingActor,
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
import { detectFileFamily } from "@/server/storage/file-signature";
import {
  generatePresignedPutUrl,
  headObject,
  isR2Available,
  readObjectHead,
} from "@/server/storage/r2.client";

// The daily purge deletes a file no cabang names from an hour past this age, so an attach and that
// purge never act on the same file.
export const ATTACHABLE_GUIDEBOOK_MAX_AGE_MS = 23 * 60 * 60 * 1000;
export const MAX_GUIDEBOOK_FILE_NAME_LENGTH = 255;

const SENTENCES = REPOST_VALUE_WORDS.id;

const SIGNATURE_BYTES = 16;
// A zip that holds at least one entry. An empty archive starts with other bytes.
const ZIP_ENTRY_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;

export type GuidebookUploadGrant = { uploadUrl: string; fileKey: string; expiresAt: Date };

export type GuidebookFileView = {
  id: string;
  fileName: string;
  contentType: string;
  byteSize: number;
  uploadedAt: Date;
};

const storageUnavailableError = (): RepostError =>
  new RepostError(
    "repost_storage_unavailable",
    503,
    "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
  );

type GuidebookFileRequestKey = "mimeType" | "sizeBytes" | "fileKey";

const wrongTypeError = (field: GuidebookFileRequestKey): RepostError =>
  invalidRepostValue(field, SENTENCES.fixed.guidebook_wrong_type, {
    reason: "guidebook_wrong_type",
  });

const sizeNotValidError = (field: GuidebookFileRequestKey): RepostError =>
  invalidRepostValue(field, SENTENCES.fixed.guidebook_size_not_valid, {
    reason: "guidebook_size_not_valid",
  });

const tooLargeError = (field: GuidebookFileRequestKey): RepostError =>
  invalidRepostValue(field, SENTENCES.fixed.guidebook_too_large, {
    reason: "guidebook_too_large",
  });

const assertGuidebookFileAllowed = (file: {
  contentType: unknown;
  sizeBytes: unknown;
}): { contentType: string; sizeBytes: number } => {
  const { contentType, sizeBytes } = file;
  const allowedTypes = Object.keys(READING_DOCUMENT_RULES.extensions);
  if (typeof contentType !== "string" || !allowedTypes.includes(contentType)) {
    throw wrongTypeError("mimeType");
  }
  if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw sizeNotValidError("sizeBytes");
  }
  if (sizeBytes > READING_DOCUMENT_RULES.maxBytes) throw tooLargeError("sizeBytes");
  return { contentType, sizeBytes };
};

const assertGuidebookNotLockedByContactRemoval = async (
  db: Pick<Database, "select">,
  competitionId: string,
): Promise<void> => {
  if (!(await isLockedByContactRemoval(db, competitionId))) return;
  const refusal = fieldLockedError(["guidebooks"]);
  throw withRefusalReason(refusal, { reason: "field_staff_only" });
};

/**
 * Presigns a direct-to-storage PUT for one guidebook file. It writes nothing: the key reaches the
 * repost only when the editor attaches it. The declared size is signed into the address, so storage
 * refuses a PUT of any other size.
 */
export const createGuidebookUploadGrant = async (
  actor: RepostReadingActor,
  competitionId: string,
  file: { contentType: unknown; sizeBytes: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<GuidebookUploadGrant> => {
  const repost = await loadRepost(db, competitionId);
  if (actor.kind === "staff") assertRepostIsUnclaimedStaffRepost(repost);
  // Before the edit check, so another channel reads as not found whatever the account's edit right.
  await assertActorFamilyMayReadRepost(actor, repost, db);
  await assertEditorMayEditRepost(db, editorOfReadingActor(actor), repost);
  if (actor.kind === "poster") await assertWorkspaceNotSuspendedForEditor(db, repost);
  if (actor.kind === "poster") await assertGuidebookNotLockedByContactRemoval(db, competitionId);
  assertRepostNotTakenDown(repost);
  const { contentType, sizeBytes } = assertGuidebookFileAllowed(file);
  if (!isR2Available()) throw storageUnavailableError();

  const extension = READING_DOCUMENT_RULES.extensions[contentType];
  const fileKey = `${guidebookKeyPrefix(competitionId)}${randomUUID()}.${extension}`;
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

const contentTypeOfKey = (r2Key: string): string | null => {
  const match = Object.entries(READING_DOCUMENT_RULES.extensions).find(([, extension]) =>
    r2Key.endsWith(`.${extension}`),
  );
  return match?.[0] ?? null;
};

const assertGuidebookKeyBelongsToRepost = (competitionId: string, fileKey: unknown): string => {
  const refusal = invalidRepostValue("fileKey", "Berkas tidak cocok dengan repost ini.");
  const prefix = guidebookKeyPrefix(competitionId);
  if (typeof fileKey !== "string" || !fileKey.startsWith(prefix)) throw refusal;
  if (!KEY_TAIL_PATTERN.test(fileKey.slice(prefix.length))) throw refusal;
  if (contentTypeOfKey(fileKey) === null) throw refusal;
  return fileKey;
};

const assertGuidebookFileName = (fileName: unknown): string => {
  const refusal = invalidRepostValue("fileName", "Nama berkas tidak valid.");
  if (typeof fileName !== "string") throw refusal;
  const trimmed = fileName.trim();
  if (trimmed === "" || trimmed.length > MAX_GUIDEBOOK_FILE_NAME_LENGTH) throw refusal;
  if (hasLineBreakOrControlCharacter(trimmed)) throw refusal;
  return trimmed;
};

const holdsBytesOfType = (bytes: Uint8Array, contentType: string): boolean => {
  const family = detectFileFamily(bytes);
  if (contentType === "application/pdf") return family === "application/pdf";
  // The bytes of a DOCX prove a zip and no more.
  return (
    family === "application/zip" &&
    ZIP_ENTRY_SIGNATURE.every((byte, index) => bytes[index] === byte)
  );
};

/**
 * The content type of a stored guidebook file, read from its extension and confirmed by its first
 * bytes. Null when the object is missing or empty, or when its bytes are of another kind.
 */
export const detectStoredGuidebookType = async (r2Key: string): Promise<string | null> => {
  const contentType = contentTypeOfKey(r2Key);
  if (contentType === null) return null;
  const object = await headObject(r2Key);
  if (object === null || object.sizeBytes <= 0) return null;
  const bytes = await readObjectHead(r2Key, SIGNATURE_BYTES);
  return holdsBytesOfType(bytes, contentType) ? contentType : null;
};

// A file with no storage time is one the daily purge keeps too.
const assertFileWasStoredRecently = (storedAt: Date | null): void => {
  if (!storedAt) return;
  if (Date.now() - storedAt.getTime() <= ATTACHABLE_GUIDEBOOK_MAX_AGE_MS) return;
  throw invalidRepostValue("fileKey", SENTENCES.fixed.guidebook_upload_expired, {
    reason: "guidebook_upload_expired",
  });
};

// The size and the type are what storage says. Nothing the uploader declared is read.
const readAllowedStoredGuidebook = async (
  fileKey: string,
): Promise<{ contentType: string; byteSize: number }> => {
  if (!isR2Available()) throw storageUnavailableError();
  const object = await headObject(fileKey);
  if (object === null) {
    throw invalidRepostValue("fileKey", SENTENCES.fixed.guidebook_not_uploaded, {
      reason: "guidebook_not_uploaded",
    });
  }
  assertFileWasStoredRecently(object.lastModified);
  if (object.sizeBytes <= 0) throw sizeNotValidError("fileKey");
  if (object.sizeBytes > READING_DOCUMENT_RULES.maxBytes) throw tooLargeError("fileKey");
  const contentType = await detectStoredGuidebookType(fileKey);
  if (contentType === null) throw wrongTypeError("fileKey");
  return { contentType, byteSize: object.sizeBytes };
};

type GuidebookMutation = { tx: TransactionClient; repost: RepostRow };

type WriteGuidebookAudit = (metadata: Record<string, unknown>) => Promise<void>;

// Staff writes run under the platform_ops runner and audit to the operator log. A poster's writes run
// under the manual runner and audit to the workspace log.
const runGuidebookMutation = <T>(
  actor: RepostReadingActor,
  competitionId: string,
  db: Database,
  mutate: (mutation: GuidebookMutation, writeAudit: WriteGuidebookAudit) => Promise<T>,
): Promise<T> => {
  if (actor.kind === "staff") {
    return runStaffRepostMutation(actor.userId, competitionId, db, (context) =>
      mutate(context, (metadata) =>
        writeAuditRow(context, REPOST_AUDIT_EVENTS.guidebookAttached, { metadata }),
      ),
    );
  }
  return runManualRepostMutation(actor.editor, competitionId, db, async (mutation) => {
    await assertGuidebookNotLockedByContactRemoval(mutation.tx, mutation.repost.id);
    return mutate(mutation, (metadata) =>
      writeManualAuditRow(mutation, MANUAL_REPOST_AUDIT_ACTIONS.guidebookAttached, metadata),
    );
  });
};

const assertKeyNotAttached = async (tx: TransactionClient, fileKey: string): Promise<void> => {
  const [held] = await tx
    .select({ id: repostGuidebookFiles.id })
    .from(repostGuidebookFiles)
    .where(eq(repostGuidebookFiles.r2Key, fileKey))
    .limit(1);
  if (!held) return;
  throw invalidRepostValue("fileKey", SENTENCES.fixed.guidebook_already_attached, {
    reason: "guidebook_already_attached",
  });
};

/**
 * Records an uploaded object as a guidebook file of the repost, after its key, name, age, size and
 * first bytes have been checked. Nothing names it until a save does.
 */
export const attachGuidebookFile = async (
  actor: RepostReadingActor,
  competitionId: string,
  input: { fileKey: unknown; fileName: unknown },
  db: Database = getDb(),
): Promise<GuidebookFileView> => {
  const fileKey = assertGuidebookKeyBelongsToRepost(competitionId, input.fileKey);
  const fileName = assertGuidebookFileName(input.fileName);
  const { contentType, byteSize } = await readAllowedStoredGuidebook(fileKey);

  return runGuidebookMutation(actor, competitionId, db, async (mutation, writeAudit) => {
    assertRepostNotTakenDown(mutation.repost);
    await assertKeyNotAttached(mutation.tx, fileKey);
    const [file] = await mutation.tx
      .insert(repostGuidebookFiles)
      .values({ competitionId, r2Key: fileKey, fileName, contentType, byteSize })
      .returning({
        id: repostGuidebookFiles.id,
        fileName: repostGuidebookFiles.fileName,
        contentType: repostGuidebookFiles.contentType,
        byteSize: repostGuidebookFiles.byteSize,
        uploadedAt: repostGuidebookFiles.uploadedAt,
      });
    if (!file) throw new Error("Failed to attach the guidebook file");
    await writeAudit({ guidebookFileId: file.id });
    return file;
  });
};
