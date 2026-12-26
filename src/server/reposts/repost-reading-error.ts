import type { RefusedAddressReason } from "@/server/net/public-web-page-fetch";
import { invalidRepostValue, RepostError } from "@/server/reposts/repost-error";

const SOCIAL_MEDIA_ADDRESS_MESSAGE =
  "Tautan media sosial tidak bisa dibaca di sini. Pakai tautan situs lomba.";
const NOT_PUBLIC_ADDRESS_MESSAGE =
  "Tautan situs harus berupa alamat web publik yang diawali http:// atau https://.";

/** The 400 for a website address that is not a public web address, on the field websiteUrl. */
export const websiteAddressRefusedError = (reason: RefusedAddressReason): RepostError =>
  invalidRepostValue(
    "websiteUrl",
    reason === "social_media_host" ? SOCIAL_MEDIA_ADDRESS_MESSAGE : NOT_PUBLIC_ADDRESS_MESSAGE,
  );

export const guidebookFileNotFoundError = (): RepostError =>
  new RepostError(
    "repost_guidebook_file_not_found",
    400,
    "Berkas buku panduan tidak ditemukan pada repost ini.",
    { fields: ["guidebookFileId"] },
  );

export const readingUnavailableError = (): RepostError =>
  new RepostError(
    "repost_reading_unavailable",
    503,
    "Pembacaan otomatis sedang tidak tersedia. Isi kolomnya secara manual.",
  );

export const nothingToReadError = (): RepostError =>
  new RepostError(
    "repost_reading_nothing_to_read",
    422,
    "Tidak ada yang bisa dibaca. Isi teks postingan, unggah dokumen, atau tambahkan gambar poster.",
  );

export const readingRateLimitedError = (retryAfterSeconds: number): RepostError =>
  new RepostError(
    "repost_reading_rate_limited",
    429,
    "Terlalu banyak permintaan baca otomatis. Coba lagi nanti.",
    undefined,
    retryAfterSeconds,
  );

export const readingRefusedError = (): RepostError =>
  new RepostError(
    "repost_reading_refused",
    502,
    "Pembaca otomatis menolak membaca isi ini. Isi kolomnya secara manual.",
  );

export const readingCutShortError = (): RepostError =>
  new RepostError(
    "repost_reading_cut_short",
    502,
    "Pembaca otomatis berhenti sebelum selesai. Isi kolomnya secara manual.",
  );

const READING_FAILED_MESSAGE =
  "Pembacaan otomatis gagal. Coba lagi atau isi kolomnya secara manual.";

export const readingFailedError = (): RepostError =>
  new RepostError("repost_reading_failed", 502, READING_FAILED_MESSAGE);

/**
 * A request the outside service answered with an error. The status and error type reach the log
 * line and nothing else: the answer to the caller is the plain failed-reading refusal.
 */
export class ReadingServiceFailure extends RepostError {
  constructor(
    public readonly serviceStatus: number | undefined,
    public readonly serviceErrorType: string | null,
  ) {
    super("repost_reading_failed", 502, READING_FAILED_MESSAGE);
  }
}

export const readingTimeoutError = (): RepostError =>
  new RepostError(
    "repost_reading_timeout",
    504,
    "Pembacaan otomatis terlalu lama. Coba lagi atau isi kolomnya secara manual.",
  );
