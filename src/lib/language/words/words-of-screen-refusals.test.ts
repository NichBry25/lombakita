import { describe, expect, it } from "vitest";
import { CANDIDATE_PAYMENT_WORDS } from "./candidate-payment-words";
import { COMPETITION_PAGE_WORDS } from "./competition-page-words";
import { DELETED_ACCOUNT_WORDS } from "./deleted-account-words";
import { ORGANIZER_COMPETITION_PAGE_WORDS } from "./organizer-competition-page-words";
import { PARTICIPANT_REMOVAL_WORDS } from "./participant-removal-words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { SERVICE_FEE_WORDS } from "./service-fee-words";

describe("the Indonesian side", () => {
  const removal = PARTICIPANT_REMOVAL_WORDS.id.refusals;
  const payment = CANDIDATE_PAYMENT_WORDS.id;
  const page = COMPETITION_PAGE_WORDS.id;
  const repost = REPOST_REFUSAL_WORDS.id.accountRefusals;

  it.each([
    [removal.participant_removal_invalid_payload, "Permintaan penghapusan peserta tidak valid."],
    [removal.participant_removal_not_found, "Peserta tidak ditemukan."],
    [removal.participant_removal_closed, "Peserta tidak dapat dihapus setelah acara dimulai."],
    [
      removal.participant_removal_unavailable,
      "Penghapusan peserta tidak tersedia untuk lomba ini saat ini.",
    ],
    [
      removal.participant_removal_host_participant,
      "Anda terdaftar sebagai peserta di lomba ini, jadi tidak dapat menghapus peserta.",
    ],
    [
      removal.participant_removal_conflict,
      "Data peserta baru saja berubah. Muat ulang halaman lalu coba lagi.",
    ],
    [removal.participant_removal_undo_unavailable, "Penghapusan ini tidak dapat dibatalkan lagi."],
    [
      removal.payment_transfer_awaiting_review,
      "Periksa bukti transfer peserta ini terlebih dahulu sebelum menghapusnya.",
    ],
    [
      removal.team_removal_needs_whole_team,
      "Tim akan kurang dari jumlah minimum anggota. Konfirmasi untuk menghapus seluruh tim.",
    ],
    [
      removal.team_removal_captain_payment_open,
      "Selesaikan pembayaran tim terlebih dahulu, atau hapus seluruh tim.",
    ],
    [removal.team_removal_new_captain_invalid, "Kapten baru harus anggota aktif tim ini."],
    [
      removal.team_removal_new_captain_with_whole_team,
      "Kapten baru tidak dipilih saat seluruh tim dihapus.",
    ],
    [
      payment.teamProofRefused("Budi"),
      "Bukti transfer tim ini sudah dikirim oleh Budi. Jika Anda juga sudah mentransfer, hubungi penyelenggara.",
    ],
    [payment.teamProofRefusedUnnamed("Kalimat dari server."), "Kalimat dari server."],
    [
      SERVICE_FEE_WORDS.id.banner.refusals.fee_rule_consent_stale,
      "Biaya layanan baru saja berubah. Muat ulang halaman lalu periksa lagi.",
    ],
    [
      ORGANIZER_COMPETITION_PAGE_WORDS.id.results.categoryNotFound,
      "Cabang tidak ditemukan di lomba ini.",
    ],
    [repost.repost_email_not_confirmed, "Konfirmasi email Anda dulu sebelum menambahkan lomba."],
    [repost.host_trust_removed, "Akun ini tidak bisa menambahkan lomba."],
    [page.reviewWriterWithoutName, "Peserta"],
    [DELETED_ACCOUNT_WORDS.id.name, "Akun dihapus"],
  ])("reads as before: %#", (words, presentText) => {
    expect(words).toBe(presentText);
  });
});
