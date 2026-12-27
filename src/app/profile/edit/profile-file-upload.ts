import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_PAYMENT_WORDS } from "@/lib/language/words/candidate-payment-words";
import { PROFILE_FILE_WORDS } from "@/lib/language/words/profile-file-words";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import type { UploadProgress } from "@/lib/media/upload-progress";
import { sessionFetch } from "@/lib/session/session-fetch";
import {
  isLegacyWordDocument,
  PROFILE_FILE_RULES,
  type ProfileFileKind,
} from "@/server/user-profile/profile-files-core";
import type { CvProposal } from "@/server/user-profile/cv-reader-core";

export type UploadOutcome = { ok: true } | { ok: false; message: string };

const messageFor = (
  data: { error?: { code?: string } },
  fallback: string,
  language: AppLanguage,
): string => {
  const { refusals } = wordsIn(PROFILE_FILE_WORDS, language);
  return errorMessageFor(data.error?.code, refusals, fallback, language);
};

const readJson = async (
  res: Response,
): Promise<{ error?: { code?: string } } & Record<string, unknown>> => {
  try {
    return await res.json();
  } catch {
    return {};
  }
};

// Client-side pre-check so an empty, oversize or wrong-type file fails fast, with no request sent.
// The server re-validates regardless (this is convenience, not the security boundary).
const localValidationError = (
  kind: ProfileFileKind,
  file: File,
  language: AppLanguage,
): string | null => {
  const { refusals } = wordsIn(PROFILE_FILE_WORDS, language);
  const sendingWords = wordsIn(CANDIDATE_PAYMENT_WORDS, language);
  if (kind === "resume" && isLegacyWordDocument(file.name, file.type)) {
    return refusals.profile_resume_doc_unsupported;
  }
  const rules = PROFILE_FILE_RULES[kind];
  if (!rules.mimeTypes.includes(file.type)) return refusals.profile_file_type_not_allowed;
  if (file.size === 0) return sendingWords.emptyFile;
  if (file.size > rules.maxBytes) return refusals.profile_file_too_large;
  return null;
};

// The three-step upload: (1) request a presigned PUT URL, (2) upload the bytes straight to R2 (NO
// session header, it is a cross-origin signed request), (3) record the key +
// metadata on our own API. `uploadUrlPath` and `recordPath` are relative to /api/v1/users/me/profile.
export async function uploadProfileFile(
  expectedUserId: string,
  kind: ProfileFileKind,
  paths: { uploadUrlPath: string; recordPath: string },
  file: File,
  progress: UploadProgress,
  language: AppLanguage,
): Promise<UploadOutcome> {
  const words = wordsIn(PROFILE_FILE_WORDS, language);
  const localError = localValidationError(kind, file, language);
  if (localError) return { ok: false, message: localError };

  const base = "/api/v1/users/me/profile";

  const urlRes = await sessionFetch(expectedUserId, `${base}${paths.uploadUrlPath}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: file.name, mimeType: file.type, sizeBytes: file.size }),
  }).catch(() => null);
  if (!urlRes) return { ok: false, message: words.connectionFailed };
  const urlData = await readJson(urlRes);
  if (!urlRes.ok) {
    return { ok: false, message: messageFor(urlData, words.uploadFailed, language) };
  }

  const uploadUrl = urlData.uploadUrl as string | undefined;
  const fileKey = urlData.fileKey as string | undefined;
  if (!uploadUrl || !fileKey) return { ok: false, message: words.invalidUploadAnswer };

  const putRes = await sendFileToStorage({
    uploadUrl,
    contentType: file.type,
    file,
    progress,
  }).catch(() => null);
  if (!putRes || !putRes.ok) {
    return { ok: false, message: words.storageUploadFailed };
  }

  const recordRes = await sessionFetch(expectedUserId, `${base}${paths.recordPath}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fileKey,
      fileName: file.name,
      sizeBytes: file.size,
      mimeType: file.type,
    }),
  }).catch(() => null);
  if (!recordRes) return { ok: false, message: words.connectionFailed };
  const recordData = await readJson(recordRes);
  if (!recordRes.ok) {
    return { ok: false, message: messageFor(recordData, words.uploadFailed, language) };
  }

  return { ok: true };
}

export type CvReadOutcome = { ok: true; proposal: CvProposal } | { ok: false; message: string };

// Asks the server to read the stored resume of the signed-in account. Nothing is saved by it.
export async function readStoredResume(
  expectedUserId: string,
  language: AppLanguage,
): Promise<CvReadOutcome> {
  const words = wordsIn(PROFILE_FILE_WORDS, language);
  const res = await sessionFetch(
    expectedUserId,
    "/api/v1/users/me/profile/uploads/resume/reading",
    { method: "POST" },
  ).catch(() => null);
  if (!res) return { ok: false, message: words.connectionFailed };
  const data = await readJson(res);
  if (!res.ok) return { ok: false, message: messageFor(data, words.cvReadFailed, language) };
  return { ok: true, proposal: (data.proposal ?? {}) as CvProposal };
}

// Simple owner-scoped DELETE + PATCH helpers reusing the session guard.
export async function ownerFetch(
  expectedUserId: string,
  path: string,
  init: RequestInit,
  fallback: string,
  language: AppLanguage,
): Promise<UploadOutcome> {
  const res = await sessionFetch(expectedUserId, `/api/v1/users/me/profile${path}`, init).catch(
    () => null,
  );
  if (!res) return { ok: false, message: wordsIn(PROFILE_FILE_WORDS, language).connectionFailed };
  if (!res.ok) return { ok: false, message: messageFor(await readJson(res), fallback, language) };
  return { ok: true };
}
