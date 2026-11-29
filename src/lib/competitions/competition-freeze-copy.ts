import type { CompetitionReportReason } from "@/server/competitions/competition-report-core";

// One module for what a competition under staff review says, so the detail, registration and
// registration-detail pages and the refusal maps cannot say different things.
export const COMPETITION_UNDER_REVIEW_TITLE = "Sedang diperiksa";

export const COMPETITION_UNDER_REVIEW_BODY =
  "Staf Lombakita sedang memeriksa kompetisi ini. Pendaftaran baru ditutup sementara. Jangan transfer dulu sampai pemeriksaan selesai.";

export const REGISTRATION_CLOSED_FOR_REVIEW_NOTE =
  "Pendaftaran ditutup sementara selama pemeriksaan.";

export const REGISTRATION_PAUSED_NOTE = "Pendaftaran belum dibuka kembali.";

export const PAYMENT_PAUSED_FOR_REVIEW_MESSAGE =
  "Jangan transfer dulu. Kompetisi ini sedang diperiksa staf Lombakita. Kami akan memberi tahu kamu setelah pemeriksaan selesai.";

export const UPLOADS_PAUSED_FOR_REVIEW_MESSAGE =
  "Unggahan dijeda selama pemeriksaan. Berkas yang sudah kamu kirim tetap tersimpan.";

export const COMPETITION_FREEZE_REFUSAL_COPY: Record<
  "competition_frozen" | "competition_registration_paused",
  string
> = {
  competition_frozen: "Kompetisi ini sedang diperiksa. Coba lagi setelah pemeriksaan selesai.",
  competition_registration_paused: "Pendaftaran belum dibuka kembali. Coba lagi nanti.",
};

export const COMPETITION_REPORT_REASON_LABELS: Record<CompetitionReportReason, string> = {
  penipuan: "Penipuan",
  informasi_palsu: "Informasi palsu",
  konten_tidak_pantas: "Konten tidak pantas",
  lainnya: "Lainnya",
};

export const ORGANIZER_FREEZE_BANNER_TITLE = "Kompetisi sedang diperiksa staf";

export const ORGANIZER_FREEZE_BANNER_BODY =
  "Staf Lombakita membekukan kompetisi ini. Selama pemeriksaan Anda hanya dapat melihat data serta memverifikasi atau menolak bukti transfer.";

export const ORGANIZER_COMPETITION_FROZEN_MESSAGE =
  "Kompetisi sedang diperiksa staf. Perubahan dapat dilakukan setelah pemeriksaan selesai.";

export const DATE_CHECK_BANNER_TITLE = "Perbarui jadwal lalu tampilkan lagi";

export const DATE_CHECK_BANNER_BODY =
  "Pemeriksaan selesai, tetapi batas pendaftaran terlewat selama pemeriksaan. Majukan batas pendaftaran, lalu tekan Tampilkan lagi agar kompetisi muncul di daftar dan menerima pendaftaran.";

export const COMPETITION_UNDER_REVIEW_LIST_LABEL = "Diperiksa";

export const SUSPENDED_WORKSPACE_EXPORTS_MESSAGE =
  "Ekspor data peserta tidak tersedia selama ruang kerja ditangguhkan. Nama dan status peserta tetap dapat dilihat di halaman ini.";
