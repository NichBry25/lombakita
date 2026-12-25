import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_REQUEST_WORDS } from "@/lib/language/words/competition-request-words";
import type { CompetitionReportReason } from "@/server/competitions/competition-report-core";

// One module for what a competition under staff review says, so the detail, registration and
// registration-detail pages and the refusal maps cannot say different things.
export const COMPETITION_UNDER_REVIEW_TITLE = "Sedang diperiksa";

export const COMPETITION_UNDER_REVIEW_BODY =
  "Staf Lombakita sedang memeriksa lomba ini. Pendaftaran baru ditutup sementara. Jangan transfer dulu sampai pemeriksaan selesai.";

export const REGISTRATION_PAUSED_NOTE = "Pendaftaran belum dibuka kembali.";

export const PAYMENT_PAUSED_FOR_REVIEW_MESSAGE =
  "Jangan transfer dulu. Lomba ini sedang diperiksa staf Lombakita. Kami akan memberi tahu Anda setelah pemeriksaan selesai.";

export const UPLOADS_PAUSED_FOR_REVIEW_MESSAGE =
  "Unggahan dijeda selama pemeriksaan. Berkas yang sudah Anda kirim tetap tersimpan.";

export const COMPETITION_FREEZE_REFUSAL_COPY: Record<
  "competition_frozen" | "competition_registration_paused",
  string
> = {
  competition_frozen: "Lomba ini sedang diperiksa. Coba lagi setelah pemeriksaan selesai.",
  competition_registration_paused: "Pendaftaran belum dibuka kembali. Coba lagi nanti.",
};

export const COMPETITION_REPORT_REASON_LABELS: Record<CompetitionReportReason, string> =
  COMPETITION_REQUEST_WORDS.id.report.reasons;

export const competitionReportReasonLabelsOf = (
  language: AppLanguage,
): Record<CompetitionReportReason, string> =>
  wordsIn(COMPETITION_REQUEST_WORDS, language).report.reasons;

export const ORGANIZER_FREEZE_BANNER_TITLE = "Lomba sedang diperiksa staf";

export const ORGANIZER_FREEZE_BANNER_BODY =
  "Staf Lombakita membekukan lomba ini. Selama pemeriksaan Anda hanya dapat melihat data serta memverifikasi atau menolak bukti transfer.";

export const ORGANIZER_COMPETITION_FROZEN_MESSAGE =
  "Lomba sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.";

export const DATE_CHECK_BANNER_TITLE = "Perbarui jadwal lalu tampilkan lagi";

export const DATE_CHECK_BANNER_BODY =
  "Pemeriksaan selesai, tetapi batas pendaftaran terlewat selama pemeriksaan. Majukan batas pendaftaran, lalu tekan Tampilkan lagi agar lomba muncul di daftar dan menerima pendaftaran.";

export const COMPETITION_UNDER_REVIEW_LIST_LABEL = "Diperiksa";

export const SUSPENDED_WORKSPACE_EXPORTS_MESSAGE =
  "Ekspor data tidak tersedia selama institusi ditangguhkan.";
