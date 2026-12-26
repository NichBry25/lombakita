import type { RegistrationDocumentErrorCode } from "@/server/registration-documents/registration-document-core";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { HOST_IS_ENTRANT_CODE, HOST_IS_ENTRANT_MESSAGE } from "@/lib/participants/host-is-entrant";

const DOCUMENT_REQUEST_ERROR_COPY: Partial<Record<RegistrationDocumentErrorCode, string>> = {
  document_request_invalid_value: "Periksa isian formulir lalu coba lagi.",
  document_request_already_open:
    "Peserta ini sudah memiliki permintaan dengan judul yang sama yang masih berjalan. Selesaikan permintaan tersebut sebelum membuat yang baru.",
  document_due_after_event_start: "Batas unggah tidak boleh setelah acara dimulai.",
  document_uploads_closed: "Unggahan dokumen ditutup saat acara dimulai.",
  document_request_closed_until_start:
    "Dokumen baru tidak dapat diminta sejak pendaftaran ditutup sampai acara dimulai.",
  document_request_not_found: "Permintaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  document_request_wrong_status:
    "Status permintaan ini sudah berubah. Muat ulang halaman lalu coba lagi.",
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  [HOST_IS_ENTRANT_CODE]: HOST_IS_ENTRANT_MESSAGE,
};

// Shown in place of every host control that asks a participant for a new document.
export const DOCUMENT_ASKING_PAUSED_NOTICE =
  "Pendaftaran sudah ditutup, jadi dokumen baru tidak dapat diminta sampai acara dimulai. Peserta tetap dapat mengunggah dokumen yang sudah diminta sebelumnya.";

export function resolveDocumentRequestErrorMessage(
  code: string | undefined,
  fallback: string,
): string {
  if (!code) return fallback;
  return DOCUMENT_REQUEST_ERROR_COPY[code as RegistrationDocumentErrorCode] ?? fallback;
}
