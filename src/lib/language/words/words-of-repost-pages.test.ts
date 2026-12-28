import { describe, expect, it } from "vitest";
import { REPOST_CLAIM_WORDS } from "./repost-claim-words";
import { REPOST_LIST_WORDS } from "./repost-list-words";

const claim = REPOST_CLAIM_WORDS.id;
const { list, statuses, reason, workerReview } = REPOST_LIST_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the list heading", list.title, "Repost saya"],
    ["the new repost", list.newRepost, "Repost baru"],
    ["the close column", list.closeColumn, "Pendaftaran ditutup"],
    [
      "the empty help",
      list.emptyDescription,
      "Mulai dari tombol Repost baru, isi datanya, lalu tayangkan.",
    ],
    ["the claimed state", statuses.claimed, "Diklaim"],
    ["the taken down state", statuses.takenDown, "Diturunkan"],
    ["the reason button name", reason.buttonName("Lomba A"), "Lihat alasan Lomba A"],
    ["the reason pop-up", reason.popUpTitle, "Alasan repost diturunkan"],
    ["the review heading", workerReview.heading, "Catatan pembaca Instagram"],
    ["the duplicate link name", workerReview.duplicateLinkName("A"), "A, buka di tab baru"],
    ["the action question", claim.actionQuestion, "Apa yang ingin Anda lakukan?"],
    ["the email method", claim.methods.organization_email, "Email organisasi"],
    ["the staff method", claim.methods.staff_check, "Pemeriksaan tim Lombakita dengan dokumen"],
    ["the missing proof", claim.missing.method, "Pilih bukti."],
    ["the failed send", claim.sendFailed, "Klaim gagal dikirim. Coba lagi."],
    [
      "the broken connection",
      claim.networkError,
      "Gagal mengirim permintaan karena gangguan koneksi.",
    ],
    ["the moved outcome", claim.outcomes.moved, "Lomba ini sudah dipindahkan ke institusi Anda."],
    ["the document count", claim.documents.count(2, 3), "2 dari 3 dokumen"],
    [
      "the formats help",
      claim.documents.formatsHelp("10 MB"),
      "PDF, JPEG, atau PNG, maksimal 10 MB per dokumen.",
    ],
    ["the large document", claim.documents.tooLarge("10 MB"), "Ukuran dokumen melebihi 10 MB."],
  ])("keeps %s", (_name, actual, present) => {
    expect(actual).toBe(present);
  });
});
