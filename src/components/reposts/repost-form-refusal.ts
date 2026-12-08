import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";

type RefusalPayload = {
  code: string | null;
  message: string | null;
  fields: string[];
  listingPath: string | null;
};

export type Refusal = {
  message: string;
  fieldErrors: RepostFieldErrors;
  listingPath: string | null;
};

const REQUIRED_FIELD_MESSAGE = "Wajib diisi.";

const REFUSAL_COPY: Partial<Record<string, string>> = {
  forbidden: "Kamu tidak punya akses untuk mengubah repost ini.",
  repost_not_found: "Repost tidak ditemukan.",
  repost_storage_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
  repost_already_taken_down: "Repost ini sudah diturunkan.",
  repost_email_not_confirmed: "Konfirmasi email kamu dulu sebelum melanjutkan.",
  host_trust_removed: "Akun ini tidak bisa menambahkan lomba.",
  competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  repost_reading_unavailable:
    "Pembacaan postingan sedang tidak tersedia. Isi kolomnya secara manual.",
  repost_reading_rate_limited: "Pembacaan postingan sudah terlalu sering. Coba lagi nanti.",
  repost_reading_nothing_to_read:
    "Tidak ada yang bisa dibaca. Tempel keterangan, pilih dokumen, atau tambahkan gambar poster.",
  repost_reading_refused:
    "Isi postingan ini tidak bisa dibaca otomatis. Isi kolomnya secara manual.",
  repost_reading_cut_short:
    "Pembacaan berhenti sebelum selesai. Coba lagi atau isi kolomnya secara manual.",
  repost_reading_failed: "Pembacaan postingan gagal. Coba lagi atau isi kolomnya secara manual.",
  repost_reading_timeout:
    "Pembacaan postingan terlalu lama. Coba lagi atau isi kolomnya secara manual.",
  operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  operator_actor_not_platform_ops:
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
};

// The codes that carry Retry-After, each with the sentence that opens its wait message.
const WAIT_MESSAGE_OPENING: Partial<Record<string, string>> = {
  rate_limited: "Terlalu banyak permintaan.",
  repost_reading_rate_limited: "Pembacaan postingan sudah terlalu sering.",
};

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

// Minutes below an hour, otherwise hours. Both round up, so the wait is never understated.
const retryAfterPhraseOf = (response: Response): string | null => {
  const seconds = Number(response.headers.get("Retry-After"));
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const minutes = Math.ceil(seconds / SECONDS_PER_MINUTE);
  if (minutes < MINUTES_PER_HOUR) return `${minutes} menit`;
  return `${Math.ceil(minutes / MINUTES_PER_HOUR)} jam`;
};

const waitMessageOf = (code: string | null, response: Response): string | null => {
  const opening = code === null ? undefined : WAIT_MESSAGE_OPENING[code];
  const phrase = retryAfterPhraseOf(response);
  if (opening === undefined || phrase === null) return null;
  return `${opening} Coba lagi dalam ${phrase}.`;
};

const readRefusalPayload = async (response: Response): Promise<RefusalPayload> => {
  try {
    const body = (await response.json()) as {
      error?: {
        code?: unknown;
        message?: unknown;
        details?: { fields?: unknown; listingPath?: unknown };
      };
    };
    const error = body.error;
    const fields = Array.isArray(error?.details?.fields)
      ? error.details.fields.filter((field): field is string => typeof field === "string")
      : [];
    return {
      code: typeof error?.code === "string" ? error.code : null,
      message: typeof error?.message === "string" ? error.message : null,
      fields,
      listingPath:
        typeof error?.details?.listingPath === "string" ? error.details.listingPath : null,
    };
  } catch {
    return { code: null, message: null, fields: [], listingPath: null };
  }
};

const toFieldErrors = (payload: RefusalPayload, message: string): RepostFieldErrors => {
  const isIncomplete = payload.code === "repost_publish_incomplete";
  const fieldMessage = isIncomplete ? REQUIRED_FIELD_MESSAGE : message;
  const errors: RepostFieldErrors = {};
  for (const field of payload.fields) errors[field] = fieldMessage;
  return errors;
};

/** Reads a refused response into the sentence to show and the fields it names. */
export const toRefusal = async (response: Response, fallback: string): Promise<Refusal> => {
  const payload = await readRefusalPayload(response);
  const serverMessage = payload.message ?? fallback;
  const message =
    waitMessageOf(payload.code, response) ??
    errorMessageFor(payload.code, REFUSAL_COPY, serverMessage);
  return {
    message,
    fieldErrors: toFieldErrors(payload, message),
    listingPath: payload.listingPath,
  };
};

export const jsonRequest = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});
