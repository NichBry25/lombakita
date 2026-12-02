import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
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
  repost_storage_unavailable: "Unggahan gambar sedang tidak tersedia. Coba lagi nanti.",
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
  const message = errorMessageFor(payload.code, REFUSAL_COPY, serverMessage);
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
