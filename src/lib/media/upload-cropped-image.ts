import { errorMessageFor, RELOAD_THEN_UPLOAD_MESSAGE } from "@/lib/errors/error-copy";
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

const TYPE_NOT_ALLOWED = "Tipe berkas tidak didukung.";
const TOO_LARGE = "Ukuran berkas melebihi batas.";
export const UPLOAD_FALLBACK = "Gagal mengunggah gambar. Coba lagi.";
const DELETE_FALLBACK = "Gagal menghapus gambar. Coba lagi.";

const MESSAGES: Partial<Record<string, string>> = {
  profile_file_invalid_payload: RELOAD_THEN_UPLOAD_MESSAGE,
  profile_file_type_not_allowed: TYPE_NOT_ALLOWED,
  profile_file_too_large: TOO_LARGE,
  profile_file_invalid_key: "Unggahan tidak cocok dengan akun ini. Unggah ulang berkas Anda.",
  profile_file_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
  institution_profile_invalid_value: RELOAD_THEN_UPLOAD_MESSAGE,
  institution_profile_storage_unavailable:
    "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
  forbidden: "Hanya pemilik institusi yang dapat mengubah gambar institusi.",
  rate_limited: "Terlalu banyak permintaan unggah. Coba lagi dalam beberapa menit.",
};

const messageFor = (data: { error?: { code?: string } }, fallback: string): string =>
  errorMessageFor(data.error?.code, MESSAGES, fallback);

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
const localValidationError = (rules: UploadRules, file: File): string | null => {
  if (!rules.mimeTypes.includes(file.type)) return TYPE_NOT_ALLOWED;
  if (file.size > rules.maxBytes) return TOO_LARGE;
  return null;
};

export async function uploadCroppedImage(
  expectedUserId: string,
  basePath: string,
  rules: UploadRules,
  file: File,
  progress: UploadProgress,
): Promise<UploadOutcome> {
  const localError = localValidationError(rules, file);
  if (localError) return { ok: false, message: localError };

  const urlRes = await sessionFetch(expectedUserId, `${basePath}/upload-url`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: file.name, mimeType: file.type, sizeBytes: file.size }),
  }).catch(() => null);
  if (!urlRes) return { ok: false, message: "Gagal terhubung ke server." };
  const urlData = await readJson(urlRes);
  if (!urlRes.ok) return { ok: false, message: messageFor(urlData, UPLOAD_FALLBACK) };

  const uploadUrl = urlData.uploadUrl as string | undefined;
  const fileKey = urlData.fileKey as string | undefined;
  if (!uploadUrl || !fileKey) return { ok: false, message: "Respons unggahan tidak valid." };

  const putRes = await sendFileToStorage({
    uploadUrl,
    contentType: file.type,
    file,
    progress,
  }).catch(() => null);
  if (!putRes || !putRes.ok) {
    return { ok: false, message: "Gagal mengunggah berkas ke penyimpanan." };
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
  if (!recordRes) return { ok: false, message: "Gagal terhubung ke server." };
  if (!recordRes.ok) {
    return { ok: false, message: messageFor(await readJson(recordRes), UPLOAD_FALLBACK) };
  }

  return { ok: true };
}

export async function deleteUploadedImage(
  expectedUserId: string,
  basePath: string,
): Promise<UploadOutcome> {
  const res = await sessionFetch(expectedUserId, basePath, { method: "DELETE" }).catch(() => null);
  if (!res) return { ok: false, message: "Gagal terhubung ke server." };
  if (!res.ok) return { ok: false, message: messageFor(await readJson(res), DELETE_FALLBACK) };
  return { ok: true };
}
