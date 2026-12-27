import { errorMessageFor } from "@/lib/errors/error-copy";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { IMAGE_UPLOAD_WORDS } from "@/lib/language/words/image-upload-words";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import type { UploadProgress } from "@/lib/media/upload-progress";
import { sessionFetch } from "@/lib/session/session-fetch";

// The browser half of the presign → PUT → record upload, shared by profile and institution imagery.
// The endpoints differ only in their base path, so this takes one and derives both calls from it:
//   POST <basePath>/upload-url  → { uploadUrl, fileKey }
//   PUT  <basePath>             → records the key
//   DELETE <basePath>           → removes what is stored
//
// Recording as a separate step is what makes an abandoned upload harmless: nothing points at the
// object until the bytes are confirmed to have landed.

export type UploadRules = { maxBytes: number; mimeTypes: readonly string[] };

export type UploadOutcome = { ok: true } | { ok: false; message: string };

const messageFor = (
  data: { error?: { code?: string } },
  fallback: string,
  language: AppLanguage,
): string => {
  const { refusals } = wordsIn(IMAGE_UPLOAD_WORDS, language);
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

// Client-side pre-check so an oversize/wrong-type file fails fast without a wasted round-trip. The
// server re-validates regardless (this is convenience, not the security boundary).
const localValidationError = (
  rules: UploadRules,
  file: File,
  language: AppLanguage,
): string | null => {
  const { refusals } = wordsIn(IMAGE_UPLOAD_WORDS, language);
  if (!rules.mimeTypes.includes(file.type)) return refusals.profile_file_type_not_allowed;
  if (file.size > rules.maxBytes) return refusals.profile_file_too_large;
  return null;
};

export async function uploadCroppedImage(
  expectedUserId: string,
  basePath: string,
  rules: UploadRules,
  file: File,
  progress: UploadProgress,
  language: AppLanguage,
): Promise<UploadOutcome> {
  const words = wordsIn(IMAGE_UPLOAD_WORDS, language);
  const localError = localValidationError(rules, file, language);
  if (localError) return { ok: false, message: localError };

  const urlRes = await sessionFetch(expectedUserId, `${basePath}/upload-url`, {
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

  const recordRes = await sessionFetch(expectedUserId, basePath, {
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
  if (!recordRes.ok) {
    const recordData = await readJson(recordRes);
    return { ok: false, message: messageFor(recordData, words.uploadFailed, language) };
  }

  return { ok: true };
}

export async function deleteUploadedImage(
  expectedUserId: string,
  basePath: string,
  language: AppLanguage,
): Promise<UploadOutcome> {
  const words = wordsIn(IMAGE_UPLOAD_WORDS, language);
  const res = await sessionFetch(expectedUserId, basePath, { method: "DELETE" }).catch(() => null);
  if (!res) return { ok: false, message: words.connectionFailed };
  if (!res.ok) {
    return { ok: false, message: messageFor(await readJson(res), words.deleteFailed, language) };
  }
  return { ok: true };
}
