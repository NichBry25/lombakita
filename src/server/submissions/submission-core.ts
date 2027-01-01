import { NextResponse } from "next/server";
import { formatWib } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { SUBMISSION_WORDS } from "@/lib/language/words/submission-words";
import {
  SUBMISSION_DESCRIPTION_MAX_LENGTH,
  SUBMISSIONS_MAX_FILE_SIZE_BYTES,
} from "@/server/submissions/submission-constants";
import type { SubmissionRecord } from "@/server/db/schema";
import { DEIDENTIFIED_TEXT } from "@/server/accounts/deidentified-identity";

// Competition submission intake error codes.
// Each maps to a specific failure in the upload-url / record / read chain.
//
// `submission_invalid_payload` — body/metadata is malformed (non-object, blank fileName, wrong
//   field types, or file size over the ceiling). Body-level 400.
// `submission_invalid_file_key` — the fileKey is blank, or its prefix does not scope to the
//   target registration (`submissions/{registrationId}/...`). The prefix check is the MVP
//   security boundary; we never verify the object actually exists in R2.
// `submission_registration_not_found` — the registration row does not exist, the URL
//   competitionId does not match the registration's competition (cross-competition IDOR), or the
//   caller is not the individual owner / an active team member. All access failures collapse to
//   this single 404 so the surface never leaks whether a registration exists. (See
//   `submission_access_denied` note below.)
// `submission_access_denied` — reserved. Kept in the union for contract completeness; the
//   no-info-leak access resolver collapses every access failure to
//   `submission_registration_not_found` (404) instead, so this code is not thrown at this step.
// `submission_invalid_file_type` — the file is not an accepted format. Raised advisorily at
//   presign (from the declared filename) and authoritatively at record time, where the stored
//   object's magic-byte family must match the extension and the real size must be within the
//   ceiling. A file rejected here is deleted from R2 and no row is written.
// `submission_file_missing` — the record step ran against a key with no object behind it: the
//   browser's PUT never completed, or the presigned URL expired before it did.
// `submission_description_too_long`: the description is longer than 2,000 characters after trimming. Body-level 400.
// `submission_not_found`: a description edit or a file view reached a registration that has no submission yet. 404.
// `submission_download_unavailable`: file storage is not configured, so no file view can be minted. 503.
// `submission_changed_since_seen`: a description edit, or an upload that changes the description, does not name the state of the current submission. 409.
export type SubmissionErrorCode =
  | "submission_window_closed"
  | "submission_registration_cancelled"
  | "submission_registration_not_found"
  | "submission_upload_unavailable"
  | "submission_invalid_file_key"
  | "submission_invalid_payload"
  | "submission_invalid_file_type"
  | "submission_file_missing"
  | "submission_access_denied"
  | "submission_description_too_long"
  | "submission_not_found"
  | "submission_download_unavailable"
  | "submission_changed_since_seen"
  | "competition_frozen";

// Default HTTP status per code. `SubmissionError` accepts a per-throw status override.
const STATUS_BY_CODE: Record<SubmissionErrorCode, number> = {
  submission_window_closed: 422,
  submission_registration_cancelled: 409,
  submission_registration_not_found: 404,
  submission_upload_unavailable: 503,
  submission_invalid_file_key: 422,
  submission_invalid_payload: 400,
  submission_invalid_file_type: 422,
  submission_file_missing: 422,
  submission_access_denied: 403,
  submission_description_too_long: 400,
  submission_not_found: 404,
  submission_download_unavailable: 503,
  submission_changed_since_seen: 409,
  competition_frozen: 409,
};

export class SubmissionError extends Error {
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    public readonly code: SubmissionErrorCode,
    message: string,
    options: { status?: number; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.status = options.status ?? STATUS_BY_CODE[code];
    this.details = options.details;
  }
}

export const toSubmissionErrorResponse = (error: SubmissionError): NextResponse => {
  return NextResponse.json(
    {
      error: {
        code: error.code,
        message: error.message,
        details: error.details ?? {},
      },
    },
    { status: error.status },
  );
};

export const submissionChangedSinceSeenError = (): SubmissionError =>
  new SubmissionError(
    "submission_changed_since_seen",
    "The submission has changed since it was read",
  );

// What a candidate is told about a submission. The row can be a teammate's, so the answer names no
// storage key and no account.
export type CandidateSubmission = {
  fileName: string;
  // True when an account deletion removed the file, so there is nothing to open.
  fileErased: boolean;
  version: number;
  submittedAt: string;
  description: string | null;
};

export const toCandidateSubmission = (record: SubmissionRecord): CandidateSubmission => ({
  fileName: record.fileName,
  fileErased: record.fileKey === DEIDENTIFIED_TEXT,
  version: record.version,
  submittedAt: record.submittedAt.toISOString(),
  description: record.description,
});

// Validated, normalized file metadata accepted by the record/replace path.
//
// There is no declared content type here on purpose: the type that gets stored is derived from
// the filename and confirmed against the object's magic bytes, so a client-supplied MIME has
// nothing to contribute. `fileSizeBytes` survives only as a cheap early rejection — the size that
// is persisted is the one read back from R2.
export type ValidatedFileMetadata = {
  fileKey: string;
  fileName: string;
  fileSizeBytes: number | null;
  // Present only when the person changed the description. Without it the upload leaves the text
  // of the entry as it is.
  textChange?: {
    description: string | null;
    // The description the page showed.
    shownDescription: string | null;
  };
};

// The submission window runs from the competition's event start to the submission deadline of the
// registration's cabang, both bounds inclusive, and to the event end for a registration with no
// cabang. It is closed when either bound is null. now defaults to the current server time, and
// callers never pass a client-supplied clock.
export const isSubmissionWindowOpen = (
  window: { eventStartAt: Date | null; submissionClosesAt: Date | null },
  now: Date = new Date(),
): boolean => {
  if (!window.eventStartAt || !window.submissionClosesAt) {
    return false;
  }

  const t = now.getTime();
  return t >= window.eventStartAt.getTime() && t <= window.submissionClosesAt.getTime();
};

export const submissionWindowClosedMessageOf = (
  window: { eventStartAt: Date | null; submissionClosesAt: Date | null },
  now: Date,
  language: AppLanguage,
): string | null => {
  const { eventStartAt, submissionClosesAt } = window;
  const words = wordsIn(SUBMISSION_WORDS, language);
  if (eventStartAt && now.getTime() < eventStartAt.getTime()) {
    return words.opensOn(formatWib(eventStartAt, "longDateTime", language));
  }
  if (submissionClosesAt && now.getTime() > submissionClosesAt.getTime()) {
    return words.closedOn(formatWib(submissionClosesAt, "longDateTime", language));
  }
  return null;
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === "object" && value !== null && !Array.isArray(value);
};

// Trims the participant's note. Absent, null, blank and whitespace-only all become null. Returns a
// SubmissionError (not throws), like parseSubmissionFileMetadata.
export const parseSubmissionDescription = (value: unknown): string | null | SubmissionError => {
  if (value === undefined || value === null) {
    return null;
  }

  // Postgres text cannot hold a NUL.
  if (typeof value !== "string" || value.includes("\u0000")) {
    return new SubmissionError(
      "submission_invalid_payload",
      "description must be a string or null",
    );
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (trimmed.length > SUBMISSION_DESCRIPTION_MAX_LENGTH) {
    return new SubmissionError(
      "submission_description_too_long",
      "description must be 2000 characters or fewer",
      { details: { maxLength: SUBMISSION_DESCRIPTION_MAX_LENGTH } },
    );
  }

  return trimmed;
};

export type SubmissionDescriptionEdit = {
  description: string | null;
  // The version, the date and the description of the submission the page showed.
  seenVersion: number;
  seenSubmittedAt: Date;
  seenDescription: string | null;
};

// The largest number the version column holds.
const MAX_VERSION = 2147483647;

// The form toISOString() gives. The database cannot read a year outside this range.
const SEEN_SUBMITTED_AT_FORM = /^2\d{3}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

// The body of a description edit names the description it sets, where null clears it, and the
// version, the date and the description of the submission the page showed.
export const parseSubmissionDescriptionEdit = (
  input: unknown,
): SubmissionDescriptionEdit | SubmissionError => {
  if (!isRecord(input) || !("description" in input)) {
    return new SubmissionError(
      "submission_invalid_payload",
      "description must be a string or null",
    );
  }

  const description = parseSubmissionDescription(input.description);
  if (description instanceof SubmissionError) {
    return description;
  }

  const { version, submittedAt } = input;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return submissionChangedSinceSeenError();
  }
  if (version < 1 || version > MAX_VERSION || typeof submittedAt !== "string") {
    return submissionChangedSinceSeenError();
  }

  if (!SEEN_SUBMITTED_AT_FORM.test(submittedAt)) {
    return submissionChangedSinceSeenError();
  }

  const seenSubmittedAt = new Date(submittedAt);
  if (Number.isNaN(seenSubmittedAt.getTime())) {
    return submissionChangedSinceSeenError();
  }
  // A day that the month does not have is read as a day of the next month.
  if (seenSubmittedAt.toISOString() !== submittedAt) {
    return submissionChangedSinceSeenError();
  }

  const { shownDescription } = input;
  if (shownDescription !== null && typeof shownDescription !== "string") {
    return submissionChangedSinceSeenError();
  }

  return {
    description,
    seenVersion: version,
    seenSubmittedAt,
    seenDescription: shownDescription,
  };
};

// Parse and normalize the client-supplied file metadata. Returns a SubmissionError (not throws)
// so callers can decide how to surface it. fileKey and fileName are trimmed and must be
// non-blank; fileSizeBytes, when present, must be a non-negative integer within the size ceiling.
// A `fileMimeType` key is accepted and ignored rather than rejected, so an older client sending
// one is not broken by its removal.
export const parseSubmissionFileMetadata = (
  input: unknown,
): ValidatedFileMetadata | SubmissionError => {
  if (!isRecord(input)) {
    return new SubmissionError(
      "submission_invalid_payload",
      "Submission metadata must be an object",
    );
  }

  const { fileKey, fileName, fileSizeBytes } = input;

  if (typeof fileKey !== "string" || fileKey.trim().length === 0) {
    return new SubmissionError("submission_invalid_file_key", "fileKey is required");
  }

  // Postgres text cannot hold a NUL.
  if (typeof fileName !== "string" || fileName.trim().length === 0 || fileName.includes("\u0000")) {
    return new SubmissionError("submission_invalid_payload", "fileName is required");
  }

  let normalizedSize: number | null = null;
  if (fileSizeBytes !== undefined && fileSizeBytes !== null) {
    if (
      typeof fileSizeBytes !== "number" ||
      !Number.isInteger(fileSizeBytes) ||
      fileSizeBytes < 0
    ) {
      return new SubmissionError(
        "submission_invalid_payload",
        "fileSizeBytes must be a non-negative integer",
      );
    }
    if (fileSizeBytes > SUBMISSIONS_MAX_FILE_SIZE_BYTES) {
      return new SubmissionError(
        "submission_invalid_payload",
        "fileSizeBytes exceeds maximum size",
        {
          details: { maxBytes: SUBMISSIONS_MAX_FILE_SIZE_BYTES },
        },
      );
    }
    normalizedSize = fileSizeBytes;
  }

  const metadata = {
    fileKey: fileKey.trim(),
    fileName: fileName.trim(),
    fileSizeBytes: normalizedSize,
  };
  if (!("description" in input)) {
    return metadata;
  }

  const description = parseSubmissionDescription(input.description);
  if (description instanceof SubmissionError) {
    return description;
  }

  const { shownDescription } = input;
  if (shownDescription !== null && typeof shownDescription !== "string") {
    return submissionChangedSinceSeenError();
  }

  return { ...metadata, textChange: { description, shownDescription } };
};
