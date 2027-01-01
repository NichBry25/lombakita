import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/submissions/submission-service");

import { randomUUID } from "node:crypto";
import { and, eq, getTableColumns, isNull, sql } from "drizzle-orm";
import { getDb, type Database } from "@/server/db/client";
import {
  competitionCategories,
  competitionRegistrations,
  competitions,
  competitionSubmissions,
  teamMemberships,
  type SubmissionRecord,
  institutions,
  users,
} from "@/server/db/schema";
import {
  deleteObject,
  generatePresignedGetUrl,
  generatePresignedPutUrl,
  headObject,
  isR2Available,
  listObjects,
  readObjectHead,
} from "@/server/storage/r2.client";
import {
  decideSubmissionFileServing,
  PRESIGNED_DOWNLOAD_EXPIRY_SECONDS,
} from "@/server/participants/submission-file-service";
import { DEIDENTIFIED_TEXT } from "@/server/accounts/deidentified-identity";
import { buildContentDisposition } from "@/lib/recruiter-verification/verification-document";
import { detectFileFamily } from "@/server/storage/file-signature";
import {
  isSubmissionWindowOpen,
  submissionChangedSinceSeenError,
  SubmissionError,
  type SubmissionDescriptionEdit,
  type ValidatedFileMetadata,
} from "@/server/submissions/submission-core";
import {
  buildSubmissionRegistrationPrefix,
  SUBMISSIONS_MAX_FILE_SIZE_BYTES,
  SUBMISSIONS_UPLOAD_EXPIRY_SECONDS,
} from "@/server/submissions/submission-constants";
import {
  registrationCabangJoinOn,
  registrationSubmissionClosesAtSql,
} from "@/server/submissions/submission-window-sql";
import {
  currentSubmissionIdSql,
  highestReadVersionOfRegistrationSql,
} from "@/server/submissions/current-submission-sql";
import { acquireEntrySubmissionLock } from "@/server/submissions/entry-submission-lock";
import { registrationCabangTitleSql } from "@/server/candidate-registrations/registration-cabang-facts-sql";
import {
  familyMatchesFileName,
  SUBMISSION_FORMAT_HINT,
  submissionMimeTypeForFileName,
} from "@/lib/submissions/submission-file";
import { logger } from "@/lib/logger";
import { assertCompetitionNotFrozen } from "@/server/competitions/competition-access";
import { enqueueSubmissionReceived } from "@/server/async/enqueue";
import { finishAfterResponse } from "@/server/async/finish-after-response";
import { recordOrganizerActivityQuietly } from "@/server/notifications/organizer-activity-batch";

type TransactionClient = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DbOrTx = Database | TransactionClient;

// ── Access resolution ───────────────────────────────────────────────────────

export type AccessRegistration = {
  id: string;
  competitionId: string;
  registrationType: "individual" | "team";
  status: "confirmed" | "cancelled" | "pending_payment";
  studentId: string;
  teamId: string | null;
};

type AccessCompetition = {
  id: string;
  title: string;
  slug: string;
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  submissionClosesAt: Date | null;
  cabangId: string | null;
  cabangTitle: string | null;
  frozenAt: Date | null;
};

export type SubmissionAccess = {
  registration: AccessRegistration;
  competition: AccessCompetition;
};

// Load the registration joined to its competition and its cabang (for the submission window and the
// competitionId cross-check).
// Soft-deleted competitions are excluded — their registration surface returns null (→ 404).
const loadRegistrationWithCompetition = async (
  registrationId: string,
  db: DbOrTx,
): Promise<SubmissionAccess | null> => {
  const [row] = await db
    .select({
      registrationId: competitionRegistrations.id,
      competitionId: competitionRegistrations.competitionId,
      registrationType: competitionRegistrations.registrationType,
      registrationStatus: competitionRegistrations.status,
      studentId: competitionRegistrations.studentId,
      teamId: competitionRegistrations.teamId,
      competitionTitle: competitions.title,
      competitionSlug: competitions.slug,
      eventStartAt: competitions.eventStartAt,
      eventEndAt: competitions.eventEndAt,
      submissionClosesAt: registrationSubmissionClosesAtSql(),
      cabangId: competitionRegistrations.categoryId,
      cabangTitle: registrationCabangTitleSql(),
      competitionFrozenAt: competitions.frozenAt,
    })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .leftJoin(competitionCategories, registrationCabangJoinOn())
    .where(and(eq(competitionRegistrations.id, registrationId), isNull(competitions.deletedAt)))
    .limit(1);

  if (!row) {
    return null;
  }

  return {
    registration: {
      id: row.registrationId,
      competitionId: row.competitionId,
      registrationType: row.registrationType,
      status: row.registrationStatus,
      studentId: row.studentId,
      teamId: row.teamId,
    },
    competition: {
      id: row.competitionId,
      title: row.competitionTitle,
      slug: row.competitionSlug,
      eventStartAt: row.eventStartAt,
      eventEndAt: row.eventEndAt,
      submissionClosesAt: row.submissionClosesAt,
      cabangId: row.cabangId,
      cabangTitle: row.cabangTitle,
      frozenAt: row.competitionFrozenAt,
    },
  };
};

// The submission access boundary. Individual: the registering candidate only. Team: ANY active
// team member (not just the captain). Returns a boolean — callers map false to a 404 with no
// info leak.
export const canAccessRegistration = async (
  registration: AccessRegistration,
  userId: string,
  db: DbOrTx,
): Promise<boolean> => {
  if (registration.registrationType === "individual") {
    return registration.studentId === userId;
  }

  if (!registration.teamId) {
    return false;
  }

  const [membership] = await db
    .select({ id: teamMemberships.id })
    .from(teamMemberships)
    .where(
      and(
        eq(teamMemberships.teamId, registration.teamId),
        eq(teamMemberships.userId, userId),
        eq(teamMemberships.status, "active"),
      ),
    )
    .limit(1);

  return Boolean(membership);
};

// Resolve access for a (competitionId, registrationId, userId) triple. Returns null on ANY access
// failure — registration missing, URL competitionId not matching the registration's competition
// (cross-competition IDOR), or caller not authorized for the registration. The single null path
// keeps the surface from leaking whether a registration exists.
export const resolveSubmissionAccess = async (
  competitionId: string,
  registrationId: string,
  userId: string,
  db: DbOrTx = getDb(),
): Promise<SubmissionAccess | null> => {
  const loaded = await loadRegistrationWithCompetition(registrationId, db);

  if (!loaded) {
    return null;
  }

  // Cross-competition IDOR guard: the URL's competitionId must own this registration.
  if (loaded.registration.competitionId !== competitionId) {
    return null;
  }

  const allowed = await canAccessRegistration(loaded.registration, userId, db);

  if (!allowed) {
    return null;
  }

  return loaded;
};

const requireAccess = async (
  competitionId: string,
  registrationId: string,
  userId: string,
  db: DbOrTx,
): Promise<SubmissionAccess> => {
  const access = await resolveSubmissionAccess(competitionId, registrationId, userId, db);

  if (!access) {
    throw new SubmissionError("submission_registration_not_found", "Registration not found");
  }

  return access;
};

// A cancelled registration blocks every submission operation (read, upload-url, record).
const assertNotCancelled = (registration: AccessRegistration): void => {
  if (registration.status === "cancelled") {
    throw new SubmissionError(
      "submission_registration_cancelled",
      "Registration has been cancelled — submissions are closed",
    );
  }
};

// Asked again under the entry lock: storage and other writers are waited for between the first
// check and this one, and account deletion holds the row of the account until it is done.
const requireWriterUnderLock = async (
  tx: TransactionClient,
  competitionId: string,
  registrationId: string,
  userId: string,
): Promise<void> => {
  const [writer] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .for("key share");
  if (!writer || writer.status === "deactivated") {
    throw new SubmissionError("submission_registration_not_found", "Registration not found");
  }

  const { registration } = await requireAccess(competitionId, registrationId, userId, tx);
  assertNotCancelled(registration);
};

const getOwnSubmissionRow = async (
  registrationId: string,
  db: DbOrTx,
): Promise<SubmissionRecord | null> => {
  const [row] = await db
    .select()
    .from(competitionSubmissions)
    .where(eq(competitionSubmissions.registrationId, registrationId))
    .limit(1);

  return row ?? null;
};

// The file of the registration's entry, which for a team can lie on the row of a teammate.
const getCurrentSubmission = async (
  registrationId: string,
  db: DbOrTx,
): Promise<SubmissionRecord | null> => {
  const [row] = await db
    .select(getTableColumns(competitionSubmissions))
    .from(competitionRegistrations)
    .innerJoin(competitionSubmissions, eq(competitionSubmissions.id, currentSubmissionIdSql()))
    .where(eq(competitionRegistrations.id, registrationId))
    .limit(1);

  return row ?? null;
};

// ── Public service functions ─────────────────────────────────────────────────

// Read the current submission for a registration the caller can access. Returns null when access
// is granted but no submission has been recorded yet. A cancelled registration is blocked.
export const getSubmission = async (
  competitionId: string,
  registrationId: string,
  userId: string,
  db: Database = getDb(),
): Promise<SubmissionRecord | null> => {
  const { registration } = await requireAccess(competitionId, registrationId, userId, db);
  assertNotCancelled(registration);
  return getCurrentSubmission(registrationId, db);
};

// Mints a short-lived presigned GET for the current submission of a registration the caller can
// access, with getSubmission's checks. Served by the organizer's type rule, writes no audit row
// and names no uploader.
export const resolveSubmissionFileUrlForCandidate = async (
  competitionId: string,
  registrationId: string,
  userId: string,
  requestedDisposition: "inline" | "attachment",
  db: Database = getDb(),
): Promise<{ url: string; disposition: "inline" | "attachment" }> => {
  const { registration } = await requireAccess(competitionId, registrationId, userId, db);
  assertNotCancelled(registration);

  const submission = await getCurrentSubmission(registrationId, db);
  // An account deletion empties the key and keeps the row.
  if (!submission || submission.fileKey === DEIDENTIFIED_TEXT) {
    throw new SubmissionError(
      "submission_not_found",
      "No submission has been recorded for this registration",
    );
  }

  if (!isR2Available()) {
    throw new SubmissionError(
      "submission_download_unavailable",
      "File storage is not configured, so submission downloads are unavailable",
    );
  }

  const { disposition, contentType } = decideSubmissionFileServing(
    submission.fileMimeType,
    requestedDisposition,
  );
  const url = await generatePresignedGetUrl(submission.fileKey, PRESIGNED_DOWNLOAD_EXPIRY_SECONDS, {
    responseContentType: contentType,
    responseContentDisposition: buildContentDisposition(disposition, submission.fileName),
  });
  return { url, disposition };
};

export type UploadUrlGrant = {
  uploadUrl: string;
  fileKey: string;
  expiresAt: Date;
  // The content type bound into the signed URL. The browser MUST send exactly this on the PUT or
  // R2 rejects the signature, so it is returned rather than left for the client to guess.
  contentType: string;
};

// A page that sends no size has its own text for submission_invalid_file_key, which says to load the
// page again.
const assertDeclaredUploadSize = (sizeBytes: unknown): number => {
  if (sizeBytes === undefined) {
    throw new SubmissionError("submission_invalid_file_key", "sizeBytes is required");
  }
  if (typeof sizeBytes !== "number" || !Number.isInteger(sizeBytes) || sizeBytes <= 0) {
    throw new SubmissionError("submission_invalid_payload", "sizeBytes must be a positive integer");
  }
  if (sizeBytes > SUBMISSIONS_MAX_FILE_SIZE_BYTES) {
    throw new SubmissionError("submission_invalid_payload", "sizeBytes exceeds maximum size", {
      details: { maxBytes: SUBMISSIONS_MAX_FILE_SIZE_BYTES },
    });
  }
  return sizeBytes;
};

// Mint a presigned PUT URL the browser uses to upload a file directly to R2. The generated key is
// `submissions/{registrationId}/{uuid}` — the candidate cannot choose the key, so it is always
// correctly scoped. Degrades to a 503 (submission_upload_unavailable), never a 500, when R2 is
// not configured.
export const generateSubmissionUploadUrl = async (
  competitionId: string,
  registrationId: string,
  userId: string,
  // No declared MIME: the accepted type is derived from the filename and confirmed against the
  // stored bytes later, so a client-supplied content type has nothing left to influence.
  input: { fileName: string; sizeBytes: unknown },
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<UploadUrlGrant> => {
  const { registration, competition } = await requireAccess(
    competitionId,
    registrationId,
    userId,
    db,
  );

  if (typeof input.fileName !== "string" || input.fileName.trim().length === 0) {
    throw new SubmissionError("submission_invalid_payload", "fileName is required");
  }

  // Advisory format gate: the declared filename is client-controlled, so this only fails fast on
  // an obviously unacceptable upload. The authoritative check runs against the stored bytes in
  // createOrReplaceSubmission.
  const declaredMimeType = submissionMimeTypeForFileName(input.fileName);
  if (declaredMimeType === null) {
    throw new SubmissionError(
      "submission_invalid_file_type",
      `File format is not accepted. Allowed formats: ${SUBMISSION_FORMAT_HINT}`,
      { details: { allowedFormats: SUBMISSION_FORMAT_HINT } },
    );
  }

  const sizeBytes = assertDeclaredUploadSize(input.sizeBytes);

  if (!isSubmissionWindowOpen(competition, now)) {
    throw new SubmissionError(
      "submission_window_closed",
      "The submission window for this competition is not open",
    );
  }

  assertNotCancelled(registration);
  await assertCompetitionNotFrozen(
    db,
    competitionId,
    (code, message) => new SubmissionError(code, message),
  );

  if (!isR2Available()) {
    throw new SubmissionError(
      "submission_upload_unavailable",
      "File storage is not configured — uploads are temporarily unavailable",
    );
  }

  // The signed URL binds the type implied by the FILENAME, not the browser's own `file.type` — it
  // is empty for several accepted formats and client-controlled in every case. The type is part
  // of the signed request, and the client sends the type the server returns.
  // `requireAccess` has already confirmed this competitionId owns this registration, so it is safe
  // to build the key from it rather than re-reading the registration's own competition.
  const fileKey = `${buildSubmissionRegistrationPrefix(competitionId, registrationId)}${randomUUID()}`;
  const uploadUrl = await generatePresignedPutUrl(
    fileKey,
    declaredMimeType,
    SUBMISSIONS_UPLOAD_EXPIRY_SECONDS,
    sizeBytes,
  );
  const expiresAt = new Date(now.getTime() + SUBMISSIONS_UPLOAD_EXPIRY_SECONDS * 1000);

  // Reclaim anything left by an earlier attempt before adding another key to this prefix.
  await sweepOrphanedObjectsForRegistration(competitionId, registration, db, now);

  return { uploadUrl, fileKey, expiresAt, contentType: declaredMimeType };
};

/**
 * Reclaims objects under a registration's submission prefix that the registration's own submission
 * row does not reference — an upload that was presigned and PUT but never recorded, or one replaced by a
 * later attempt whose cleanup did not land.
 *
 * Never throws: a storage hiccup must not break the upload it runs beside. Objects younger than
 * the presign window are left alone, since an upload may be in flight against them right now.
 * Each delete takes the entry lock, so the caller must not already hold it.
 */
export const sweepOrphanedObjectsForRegistration = async (
  competitionId: string,
  registration: Pick<AccessRegistration, "id" | "teamId">,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<void> => {
  if (!isR2Available()) return;

  try {
    const prefix = buildSubmissionRegistrationPrefix(competitionId, registration.id);
    const objects = await listObjects(prefix);
    if (objects.length === 0) return;

    const ownRow = await getOwnSubmissionRow(registration.id, db);
    const referenced = ownRow ? ownRow.fileKey : null;
    const cutoff = now.getTime() - SUBMISSIONS_UPLOAD_EXPIRY_SECONDS * 1000;

    for (const object of objects) {
      if (object.key === referenced) continue;
      if (object.lastModified && object.lastModified.getTime() > cutoff) continue;
      await deleteUnrecordedObject(registration, object.key, db);
    }
  } catch (err: unknown) {
    logger.warn("submission.orphan_sweep_failed", {
      registrationId: registration.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

// How much of the stored object to read back for signature detection. Every supported signature
// lives in the first few bytes; 4 KB matches the document pipeline and costs one ranged GET.
const SIGNATURE_READ_BYTES = 4096;

type ConfirmedFile = {
  contentType: string;
  sizeBytes: number;
};

// A storage call made under the entry lock ends after this long, so storage that does not answer
// does not keep the lock.
const LOCKED_STORAGE_CALL_TIME_LIMIT_MS = 5000;

const uploadedFileMissingError = (): SubmissionError =>
  new SubmissionError(
    "submission_file_missing",
    "No uploaded file was found for this key. Upload the file before saving it.",
  );

// Deletes an object unless the registration's row names it, because a request can be sent again with
// the key of a file that is or was the current one. The entry lock is held over the read and the
// delete, so no recording comes between them, and the caller must not already hold it. Never throws,
// so the caller's own outcome stands.
const deleteUnrecordedObject = async (
  registration: Pick<AccessRegistration, "id" | "teamId">,
  fileKey: string,
  db: Database,
): Promise<void> => {
  try {
    await db.transaction(async (tx) => {
      await acquireEntrySubmissionLock(tx, registration);
      const ownRow = await getOwnSubmissionRow(registration.id, tx);
      if (ownRow?.fileKey === fileKey) return;
      await deleteObject(fileKey, LOCKED_STORAGE_CALL_TIME_LIMIT_MS);
    });
  } catch (err: unknown) {
    logger.warn("submission.unrecorded_file.delete_failed", {
      fileKey,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

/**
 * Confirms that the object actually stored at `fileKey` is a file this platform accepts, and
 * returns the content type and size to persist.
 *
 * This is the authoritative half of the upload-security model. Everything the client said —
 * filename type, size, MIME — is a claim; the bytes in the bucket are not. A file that fails any
 * check is deleted from R2 and no row is written, so a rejected upload leaves nothing behind. The
 * file the registration's row already names stays.
 *
 * The extension still matters after detection: the signature proves the FAMILY (a .docx and a
 * .zip are both zip containers), and the extension selects the specific format within a family
 * the bytes have already confirmed.
 */
const confirmStoredFile = async (
  registration: AccessRegistration,
  fileKey: string,
  fileName: string,
  db: Database,
): Promise<ConfirmedFile> => {
  const rejectFile = async (message: string): Promise<never> => {
    await deleteUnrecordedObject(registration, fileKey, db);
    throw new SubmissionError("submission_invalid_file_type", message, {
      details: { allowedFormats: SUBMISSION_FORMAT_HINT },
    });
  };

  const head = await headObject(fileKey);
  if (!head) {
    // Nothing to delete — the PUT never landed.
    throw uploadedFileMissingError();
  }

  if (head.sizeBytes === 0) {
    return rejectFile("The uploaded file is empty");
  }

  if (head.sizeBytes > SUBMISSIONS_MAX_FILE_SIZE_BYTES) {
    return rejectFile("The uploaded file exceeds the maximum size");
  }

  const headBytes = await readObjectHead(fileKey, SIGNATURE_READ_BYTES);
  const family = detectFileFamily(headBytes);

  if (family === null || !familyMatchesFileName(fileName, family)) {
    return rejectFile(
      `File contents do not match its name or are not an accepted format. Allowed formats: ${SUBMISSION_FORMAT_HINT}`,
    );
  }

  const contentType = submissionMimeTypeForFileName(fileName);
  if (contentType === null) {
    return rejectFile(`File format is not accepted. Allowed formats: ${SUBMISSION_FORMAT_HINT}`);
  }

  return { contentType, sizeBytes: head.sizeBytes };
};

type StoredText = Pick<SubmissionRecord, "description" | "descriptionById">;

// The text of the current submission with its writer, or neither when the writer's account is
// deactivated or gone. Account deletion takes that row for update before it clears texts, so this
// read either waits until the text is gone or makes the deletion wait until the new row can be
// cleared with the others.
const readStoredTextOfLivingWriter = async (
  tx: TransactionClient,
  current: SubmissionRecord | null,
): Promise<StoredText> => {
  if (!current || current.description === null) {
    return { description: null, descriptionById: null };
  }

  const writerId = current.descriptionById ?? current.submittedById;
  const [writer] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, writerId))
    .for("key share");
  if (!writer || writer.status === "deactivated") {
    return { description: null, descriptionById: null };
  }

  return { description: current.description, descriptionById: writerId };
};

// The text an upload saves. A change is taken only from a page that showed the current text, and
// account deletion removes a text by its writer (DEC-0344).
const resolveUploadedText = async (
  tx: TransactionClient,
  textChange: ValidatedFileMetadata["textChange"],
  current: SubmissionRecord | null,
  uploaderId: string,
): Promise<StoredText> => {
  if (!textChange) {
    return readStoredTextOfLivingWriter(tx, current);
  }

  const currentDescription = current?.description ?? null;
  if (textChange.shownDescription !== currentDescription) {
    throw submissionChangedSinceSeenError();
  }
  if (textChange.description === currentDescription) {
    return readStoredTextOfLivingWriter(tx, current);
  }

  const { description } = textChange;
  return { description, descriptionById: description === null ? null : uploaderId };
};

// Record (create) or replace submission metadata after the file has been uploaded to R2.
// Replace semantics: an UPSERT on registration_id, open for the whole entry window and refused
// outside it by isSubmissionWindowOpen.
//
// A first upload takes the highest version among the submissions the entry reads, plus one. A
// replacement takes the higher of that and the stored version of the locked row, plus one, so two
// uploads at once on one row never get the same number, which would drop a notice. A version is not
// unique within a team.
//
// The stored file is confirmed against its own bytes before anything is written, and the size and
// content type persisted are the ones read back from R2 — the client's reported values are used
// only to fail fast, never to describe the row.
export const createOrReplaceSubmission = async (
  competitionId: string,
  registrationId: string,
  userId: string,
  metadata: ValidatedFileMetadata,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<SubmissionRecord> => {
  const { registration, competition } = await requireAccess(
    competitionId,
    registrationId,
    userId,
    db,
  );

  // Key-prefix validation BEFORE any DB write — the ownership boundary. A caller must not be able
  // to attach a key scoped to a different registration or a different competition.
  const requiredPrefix = buildSubmissionRegistrationPrefix(competitionId, registrationId);
  if (!metadata.fileKey.startsWith(requiredPrefix)) {
    throw new SubmissionError(
      "submission_invalid_file_key",
      "fileKey is not scoped to this registration",
    );
  }

  // The key is this registration's from here on, so a refused upload leaves no file behind.
  const discardRefusedUpload = async (error: unknown): Promise<never> => {
    if (error instanceof SubmissionError && isR2Available()) {
      await deleteUnrecordedObject(registration, metadata.fileKey, db);
    }
    throw error;
  };

  const assertEntryStillTakesFiles = async (): Promise<void> => {
    if (!isSubmissionWindowOpen(competition, now)) {
      throw new SubmissionError(
        "submission_window_closed",
        "The submission window for this competition is not open",
      );
    }

    assertNotCancelled(registration);
    await assertCompetitionNotFrozen(
      db,
      competitionId,
      (code, message) => new SubmissionError(code, message),
    );
  };

  await assertEntryStillTakesFiles().catch(discardRefusedUpload);

  if (!isR2Available()) {
    throw new SubmissionError(
      "submission_upload_unavailable",
      "File storage is not configured — uploads are temporarily unavailable",
    );
  }

  // Authoritative validation, before any DB write. Throws (and deletes the offending object) when
  // the stored bytes are not an accepted format or the real size is over the ceiling.
  const confirmed = await confirmStoredFile(registration, metadata.fileKey, metadata.fileName, db);

  const recording = db.transaction(async (tx) => {
    await acquireEntrySubmissionLock(tx, registration);
    await requireWriterUnderLock(tx, competitionId, registrationId, userId);

    // A refused request with the same key can have deleted the file since it was confirmed.
    const stored = await headObject(metadata.fileKey, LOCKED_STORAGE_CALL_TIME_LIMIT_MS);
    if (!stored) {
      throw uploadedFileMissingError();
    }

    // The key this upload replaces, if any, read before the upsert so the superseded object can be
    // reclaimed afterwards.
    const previous = await getOwnSubmissionRow(registrationId, tx);
    const current = await getCurrentSubmission(registrationId, tx);
    const { description, descriptionById } = await resolveUploadedText(
      tx,
      metadata.textChange,
      current,
      userId,
    );

    const [row] = await tx
      .insert(competitionSubmissions)
      .values({
        registrationId,
        submittedById: userId,
        fileKey: metadata.fileKey,
        fileName: metadata.fileName,
        fileSizeBytes: confirmed.sizeBytes,
        fileMimeType: confirmed.contentType,
        description,
        descriptionById,
        version: sql`${highestReadVersionOfRegistrationSql(registrationId)} + 1`,
      })
      .onConflictDoUpdate({
        target: competitionSubmissions.registrationId,
        set: {
          submittedById: userId,
          fileKey: metadata.fileKey,
          fileName: metadata.fileName,
          fileSizeBytes: confirmed.sizeBytes,
          fileMimeType: confirmed.contentType,
          description,
          descriptionById,
          // The locked row can be newer than what the values read.
          version: sql`greatest(${competitionSubmissions.version} + 1, excluded.version)`,
          submittedAt: sql`now()`,
          updatedAt: sql`now()`,
        },
      })
      .returning();

    if (!row) {
      throw new Error("Submission upsert returned no row");
    }

    return { previous, row };
  });
  const { previous, row } = await recording.catch(discardRefusedUpload);

  // The row now points at the new object, so the one it replaced is unreachable. Best-effort: a
  // failure here leaks one object and must not fail a submission that has already been recorded.
  // A row emptied by an account deletion names no object.
  if (previous && previous.fileKey !== metadata.fileKey && previous.fileKey !== DEIDENTIFIED_TEXT) {
    await deleteUnrecordedObject(registration, previous.fileKey, db);
  }

  await recordOrganizerActivityQuietly(db, { registrationId, activityKind: "submission" });

  finishAfterResponse(
    enqueueSubmissionReceivedNotices(registration, row, db).catch((err: unknown) => {
      logSubmissionNoticeFailure(registrationId, err);
    }),
  );

  return row;
};

// An edit of the current file's note: same access, window, cancellation and freeze checks as the
// upload, and no new version, uploader or notice. An edit that changes the text records the
// editor as the note's writer, so de-identifying that account clears the note. A save of the same
// text writes nothing. The edit is taken only while the current submission of the entry, which can
// lie on a teammate's row, has the version, the date and the text the page showed.
export const updateSubmissionDescription = async (
  competitionId: string,
  registrationId: string,
  userId: string,
  edit: SubmissionDescriptionEdit,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<SubmissionRecord> => {
  const { registration, competition } = await requireAccess(
    competitionId,
    registrationId,
    userId,
    db,
  );

  if (!isSubmissionWindowOpen(competition, now)) {
    throw new SubmissionError(
      "submission_window_closed",
      "The submission window for this competition is not open",
    );
  }

  assertNotCancelled(registration);
  await assertCompetitionNotFrozen(
    db,
    competitionId,
    (code, message) => new SubmissionError(code, message),
  );

  const { description, seenVersion, seenSubmittedAt, seenDescription } = edit;

  return db.transaction(async (tx) => {
    await acquireEntrySubmissionLock(tx, registration);
    await requireWriterUnderLock(tx, competitionId, registrationId, userId);

    const current = await getCurrentSubmission(registration.id, tx);
    if (!current) {
      throw new SubmissionError(
        "submission_not_found",
        "No submission has been recorded for this registration",
      );
    }
    if (current.version !== seenVersion) {
      throw submissionChangedSinceSeenError();
    }
    // Both sides hold milliseconds. The column holds microseconds, which a read drops.
    if (current.submittedAt.getTime() !== seenSubmittedAt.getTime()) {
      throw submissionChangedSinceSeenError();
    }
    if (current.description !== seenDescription) {
      throw submissionChangedSinceSeenError();
    }
    if (description === current.description) {
      return current;
    }

    const descriptionById = description === null ? null : userId;
    const [row] = await tx
      .update(competitionSubmissions)
      .set({ description, descriptionById, updatedAt: sql`now()` })
      .where(eq(competitionSubmissions.id, current.id))
      .returning();
    if (!row) {
      throw new Error("Submission update returned no row");
    }

    return row;
  });
};

// The people told about an upload: the uploader for an individual entry, every active member for a
// team entry (the uploader is one of them, since only active members can reach this path).
const listSubmissionNoticeRecipientIds = async (
  registration: AccessRegistration,
  uploaderUserId: string,
  db: Database,
): Promise<string[]> => {
  if (registration.registrationType !== "team" || !registration.teamId) {
    return [uploaderUserId];
  }

  const members = await db
    .select({ userId: teamMemberships.userId })
    .from(teamMemberships)
    .where(
      and(eq(teamMemberships.teamId, registration.teamId), eq(teamMemberships.status, "active")),
    );

  return members.map((member) => member.userId);
};

const logSubmissionNoticeFailure = (registrationId: string, error: unknown): void => {
  logger.warn("submission.received.enqueue_failed", {
    registrationId,
    error: error instanceof Error ? error.message : String(error),
  });
};

// Runs after the upsert has committed. A failure here only loses a notice, so it is logged and
// never reaches the caller.
const enqueueSubmissionReceivedNotices = async (
  registration: AccessRegistration,
  submission: SubmissionRecord,
  db: Database,
): Promise<void> => {
  const recipientIds = await listSubmissionNoticeRecipientIds(
    registration,
    submission.submittedById,
    db,
  );

  // The function is kept alive until this settles, so one failed send must not settle it while
  // others are still on their way.
  const sends = await Promise.allSettled(
    recipientIds.map((recipientUserId) =>
      enqueueSubmissionReceived({
        submissionId: submission.id,
        registrationId: submission.registrationId,
        competitionId: registration.competitionId,
        uploaderUserId: submission.submittedById,
        recipientUserId,
        version: submission.version,
        fileName: submission.fileName,
      }),
    ),
  );
  for (const send of sends) {
    if (send.status === "rejected") {
      logSubmissionNoticeFailure(submission.registrationId, send.reason);
    }
  }
};

// ── Page view-model loader ────────────────────────────────────────────────────

// The submission page route carries only the registrationId (not a competitionId). This loader
// resolves access from the registrationId alone (the competitionId cross-check does not apply —
// there is no URL competitionId to forge), surfaces the competitionId the client component needs
// for its API calls, and returns the current submission state + window status. Returns null when
// the caller cannot access the registration so the page can 404.
export type SubmissionView = {
  competitionId: string;
  competitionTitle: string;
  competitionSlug: string;
  // Null when the organising institution cannot be read, which leaves the lomba without an address.
  institutionSlug: string | null;
  cabangId: string | null;
  cabangTitle: string | null;
  registrationStatus: "confirmed" | "cancelled" | "pending_payment";
  registrationType: "individual" | "team";
  eventStartAt: Date | null;
  eventEndAt: Date | null;
  submissionClosesAt: Date | null;
  windowOpen: boolean;
  // Read for display only: the upload and save paths refuse a frozen competition themselves.
  competitionUnderReview: boolean;
  submission: SubmissionRecord | null;
  // A private storage key of the organising institution's logo, for display.
  institutionLogoR2Key: string | null;
};

export const getSubmissionViewForRegistration = async (
  registrationId: string,
  userId: string,
  db: Database = getDb(),
  now: Date = new Date(),
): Promise<SubmissionView | null> => {
  const loaded = await loadRegistrationWithCompetition(registrationId, db);
  if (!loaded) {
    return null;
  }

  const allowed = await canAccessRegistration(loaded.registration, userId, db);
  if (!allowed) {
    return null;
  }

  const submission = await getCurrentSubmission(registrationId, db);
  const [institution] = await db
    .select({ logoR2Key: institutions.logoR2Key, slug: institutions.slug })
    .from(competitions)
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(eq(competitions.id, loaded.competition.id))
    .limit(1);

  return {
    competitionId: loaded.competition.id,
    competitionTitle: loaded.competition.title,
    competitionSlug: loaded.competition.slug,
    institutionSlug: institution?.slug ?? null,
    cabangId: loaded.competition.cabangId,
    cabangTitle: loaded.competition.cabangTitle,
    registrationStatus: loaded.registration.status,
    registrationType: loaded.registration.registrationType,
    eventStartAt: loaded.competition.eventStartAt,
    eventEndAt: loaded.competition.eventEndAt,
    submissionClosesAt: loaded.competition.submissionClosesAt,
    windowOpen: isSubmissionWindowOpen(loaded.competition, now),
    competitionUnderReview: loaded.competition.frozenAt !== null,
    submission,
    institutionLogoR2Key: institution?.logoR2Key ?? null,
  };
};
