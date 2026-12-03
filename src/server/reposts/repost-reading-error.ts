import { RepostError } from "@/server/reposts/repost-error";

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

export const readingFailedError = (): RepostError =>
  new RepostError(
    "repost_reading_failed",
    502,
    "Pembacaan otomatis gagal. Coba lagi atau isi kolomnya secara manual.",
  );

export const readingTimeoutError = (): RepostError =>
  new RepostError(
    "repost_reading_timeout",
    504,
    "Pembacaan otomatis terlalu lama. Coba lagi atau isi kolomnya secara manual.",
  );
