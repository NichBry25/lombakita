// What a host is told when a change to a competition is held back. The editor shows each publish
// lock's line under its field, and the refusals that carry a sentence carry these, so a refusal
// and the locked field read alike.
export const PUBLISH_LOCK_REASONS = {
  slug: "Slug tidak dapat diubah setelah kompetisi terbit, agar tautan yang sudah dibagikan tetap berfungsi.",
  mode: "Mode tidak dapat diubah setelah kompetisi terbit.",
  location:
    "Setelah kompetisi terbit, lokasi tidak dapat dikosongkan atau dipersempit. Memilih Hybrid selalu diizinkan.",
  minTeamSize: "Setelah kompetisi terbit, minimum anggota tim hanya dapat diturunkan.",
  maxTeamSize: "Setelah kompetisi terbit, maksimum anggota tim hanya dapat dinaikkan.",
  registrationEndAt:
    "Setelah kompetisi terbit, tanggal tutup pendaftaran tidak dapat diubah, kecuali setelah pemeriksaan staf selesai.",
  eventStartAt:
    "Setelah kompetisi terbit, tanggal mulai acara hanya dapat diundur, selama acara belum dimulai.",
  eventEndAt: "Setelah acara dimulai, tanggal berakhir acara hanya dapat diundur.",
  allowCancellation: "Setelah kompetisi terbit, izin pembatalan tidak dapat dicabut.",
  cancellationCutoffDays: "Setelah kompetisi terbit, batas pembatalan hanya dapat dikurangi.",
  feeAmount: "Biaya pendaftaran tidak dapat diubah setelah kompetisi terbit.",
  prizes: "Hadiah tidak dapat diubah setelah kompetisi terbit.",
} as const;

// The cabang list carries these locks itself: the server keeps the whole list as published.
export const CABANG_LIST_LOCK_REASON = "Daftar cabang terkunci setelah terbit";
// One line for the whole cancellation card, which joins the allowCancellation and
// cancellationCutoffDays locks.
export const CANCELLATION_SECTION_LOCK_REASON =
  "Setelah terbit, izin pembatalan tidak dapat dicabut dan batasnya hanya dapat dikurangi.";

export type PublishLockedField = keyof typeof PUBLISH_LOCK_REASONS;

export const isPublishLockedField = (field: string): field is PublishLockedField =>
  Object.prototype.hasOwnProperty.call(PUBLISH_LOCK_REASONS, field);

export const BOTH_MODE_MIN_TEAM_SIZE_REASON =
  "Minimum anggota tim tetap 1 karena kompetisi ini juga menerima pendaftaran individu.";

export const CLOSE_WAITS_FOR_TRANSFER_REVIEW_REASON =
  "Pendaftaran belum dapat diperpanjang karena masih ada bukti transfer yang menunggu verifikasi. Verifikasi atau tolak bukti transfer itu terlebih dahulu, lalu simpan lagi.";

export const DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON =
  "Biaya pendaftaran tidak dapat diubah karena kompetisi ini masih memiliki pendaftar aktif. Hubungi tim Lombakita.";

export const DRAFT_PRIZES_HELD_BY_REGISTRATIONS_REASON =
  "Hadiah tidak dapat diubah karena kompetisi ini masih memiliki pendaftar aktif. Hubungi tim Lombakita.";

export const PRIZE_CORRECTIONS_ONLY_REASON =
  "Setelah lomba terbit, hadiah hanya bisa ditambah, nominalnya dinaikkan, atau judulnya diperbaiki.";

export const MINIMUM_LOWER_BEFORE_CLOSE_REASON =
  "Minimum peserta hanya bisa diturunkan, dan hanya sebelum pendaftaran cabang ditutup.";

export const MINIMUM_ONLY_LOWERED_MESSAGE = "Minimum peserta hanya bisa diturunkan.";

export const MINIMUM_CLOSED_MESSAGE =
  "Minimum peserta tidak bisa diubah setelah pendaftaran cabang ditutup.";

export const COMPETITION_CHANGED_DURING_EDIT_REASON =
  "Kompetisi ini baru saja diubah atau diterbitkan. Muat ulang halaman lalu coba lagi.";

export const COMPETITION_AUDIENCE_CANNOT_BE_EMPTIED_REASON =
  "Untuk tidak bisa dikosongkan setelah kompetisi terbit. Biarkan minimal satu pilihan.";

export const PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON =
  "Status tepercaya akun Anda dicabut staf, jadi isi kompetisi yang sudah terbit tidak dapat Anda ubah. Kontak, pengumuman, bukti transfer, dan hasil tetap dapat Anda kelola.";
