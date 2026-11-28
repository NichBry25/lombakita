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
