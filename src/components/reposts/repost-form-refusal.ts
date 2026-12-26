import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import {
  REPOST_CATEGORY_FIELD_LABELS,
  REPOST_FIELD_LABELS,
} from "@/lib/reposts/repost-field-labels";
import { separatorBefore } from "@/lib/text/indonesian-list";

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

const INCOMPLETE_PUBLISH_CODE = "repost_publish_incomplete";

const CABANG_FIELD_KEY = /^categories\.(\d+)\.(\w+)$/;

const MAX_NAMED_FIELDS = 3;

const isLabelKey = <Labels extends object>(
  labels: Labels,
  key: string,
): key is Extract<keyof Labels, string> => Object.hasOwn(labels, key);

/** The words that name one request key in the banner, or null for a key the form has no label for. */
const fieldNameOf = (key: string, cabangCount: number): string | null => {
  if (isLabelKey(REPOST_FIELD_LABELS, key)) return REPOST_FIELD_LABELS[key];
  const match = CABANG_FIELD_KEY.exec(key);
  const field = match?.[2];
  if (match === null || field === undefined) return null;
  if (!isLabelKey(REPOST_CATEGORY_FIELD_LABELS, field)) return null;
  const label = REPOST_CATEGORY_FIELD_LABELS[field];
  return cabangCount >= 2 ? `Cabang ${Number(match[1]) + 1} · ${label}` : label;
};

/** The server's sentence of an incomplete repost, then up to three of the fields it names, in its order. */
const incompleteBannerOf = (
  serverMessage: string,
  fields: readonly string[],
  cabangCount: number,
): string => {
  const names = fields
    .map((key) => fieldNameOf(key, cabangCount))
    .filter((name): name is string => name !== null);
  if (names.length === 0) return serverMessage;
  const lead = serverMessage.replace(/\.$/, "");
  const shown = names.slice(0, MAX_NAMED_FIELDS);
  const restCount = names.length - shown.length;
  const listed = restCount > 0 ? [...shown, `${restCount} isian lain`] : shown;
  const list = listed
    .map((name, index) => `${separatorBefore(index, listed.length, "id")}${name}`)
    .join("");
  return `${lead}: ${list}.`;
};

const REFUSAL_COPY: Partial<Record<string, string>> = {
  forbidden: "Anda tidak punya akses untuk mengubah repost ini.",
  repost_not_found: "Repost tidak ditemukan.",
  repost_storage_unavailable: "Unggahan berkas sedang tidak tersedia. Coba lagi nanti.",
  repost_already_taken_down: "Repost ini sudah diturunkan.",
  repost_email_not_confirmed: "Konfirmasi email Anda dulu sebelum melanjutkan.",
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
  const isIncomplete = payload.code === INCOMPLETE_PUBLISH_CODE;
  const fieldMessage = isIncomplete ? REQUIRED_FIELD_MESSAGE : message;
  const errors: RepostFieldErrors = {};
  for (const field of payload.fields) errors[field] = fieldMessage;
  return errors;
};

/** Reads a refused response into the sentence to show and the fields it names. */
export const toRefusal = async (
  response: Response,
  fallback: string,
  // How many cabang the form holds, so a refused publish numbers the cabang it names.
  cabangCount = 1,
): Promise<Refusal> => {
  const payload = await readRefusalPayload(response);
  const serverMessage = payload.message ?? fallback;
  const message =
    waitMessageOf(payload.code, response) ??
    errorMessageFor(payload.code, REFUSAL_COPY, serverMessage);
  return {
    message:
      payload.code === INCOMPLETE_PUBLISH_CODE
        ? incompleteBannerOf(message, payload.fields, cabangCount)
        : message,
    fieldErrors: toFieldErrors(payload, message),
    listingPath: payload.listingPath,
  };
};

export const jsonRequest = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});
