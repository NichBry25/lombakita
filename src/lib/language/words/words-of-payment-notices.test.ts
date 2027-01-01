import { describe, expect, it } from "vitest";
import { PAYMENT_NOTICE_WORDS } from "./payment-notice-words";

const {
  proofSubmitted,
  outcomeTitles,
  verified,
  rejected,
  byNewDeadline,
  voided,
  expired,
  feeChange,
} = PAYMENT_NOTICE_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the title of a new proof", proofSubmitted.title("Robot"), "Bukti transfer baru untuk Robot"],
    ["the line to the review", proofSubmitted.emailReviewLine("URL"), "Tinjau di URL."],
    [
      "the sentence on the account statement",
      proofSubmitted.emailCompareStatement,
      "Cocokkan dengan mutasi rekening lembaga Anda sebelum memberi keputusan. Dana peserta masuk langsung ke rekening Anda, bukan ke Lombakita.",
    ],
    [
      "the title of a verification",
      outcomeTitles.verified("Robot"),
      "Pembayaran diverifikasi untuk Robot",
    ],
    [
      "the title of a rejection",
      outcomeTitles.rejected("Robot"),
      "Bukti transfer ditolak untuk Robot",
    ],
    ["the title of a void", outcomeTitles.voided("Robot"), "Bukti transfer dibatalkan untuk Robot"],
    [
      "the title of an expiry",
      outcomeTitles.expired("Robot"),
      "Pendaftaran dibatalkan otomatis untuk Robot",
    ],
    [
      "the sentence of no other action",
      verified.emailNothingToDo,
      "Pendaftaran Anda aktif. Tidak ada tindakan lain yang diperlukan.",
    ],
    [
      "the opening of a rejection",
      rejected.inboxOpening,
      "Penyelenggara menolak bukti transfer Anda.",
    ],
    [
      "the sentence of a new proof",
      rejected.uploadNewProof,
      "Unggah bukti transfer yang baru sebelum batas waktu pembayaran.",
    ],
    [
      "the sentence of no new proof",
      rejected.inboxNoNewProof,
      "Anda tidak dapat mengirim bukti baru. Hubungi penyelenggara sebelum batas waktu.",
    ],
    [
      "the sentence of a new proof by a named deadline",
      byNewDeadline.sendNewProofBefore("WAKTU"),
      "Kirim bukti transfer baru sebelum WAKTU. Jika terlewat, pendaftaran dibatalkan secara otomatis.",
    ],
    [
      "the sentence of no new proof with a named deadline",
      byNewDeadline.contactStaffBefore("WAKTU"),
      "Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak sebelum WAKTU. Jika terlewat, pendaftaran dibatalkan secara otomatis.",
    ],
    [
      "the sentence of a new proof after a check",
      byNewDeadline.sendNewProofAfterCheck,
      "Lomba ini sedang diperiksa staf Lombakita, sehingga bukti baru belum dapat dikirim. Disarankan untuk tidak transfer terlebih dahulu. Setelah pemeriksaan selesai, lihat batas waktunya di halaman pendaftaran Anda.",
    ],
    [
      "the sentence of no new proof during a check",
      byNewDeadline.contactStaffDuringCheck,
      "Anda tidak dapat mengirim bukti baru. Hanya tim Lombakita yang dapat memberi kesempatan lagi. Jika Anda sudah mentransfer, hubungi tim Lombakita lewat halaman Kontak.",
    ],
    [
      "the sentence of a passed time for a new proof",
      byNewDeadline.newProofTimePassed,
      "Batas waktu untuk mengirim bukti baru sudah lewat. Jika belum ada bukti baru, pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    ],
    [
      "the sentence of a passed time without a new proof",
      byNewDeadline.noNewProofTimePassed,
      "Anda tidak dapat mengirim bukti baru. Batas waktunya sudah lewat, sehingga pendaftaran dibatalkan secara otomatis. Jika Anda sudah mentransfer, hubungi penyelenggara.",
    ],
    [
      "the opening of a void",
      voided.inboxOpening,
      "Tim Lombakita membatalkan bukti transfer Anda, bukan penyelenggara.",
    ],
    [
      "the sentence after a void",
      voided.sendNewProof,
      "Selama pendaftaran Anda masih aktif, Anda punya waktu paling sedikit 24 jam untuk mengirim bukti transfer baru.",
    ],
    [
      "the sentence of nobody deciding",
      expired.emailNobodyDecided,
      "Pembatalan ini tidak dilakukan oleh penyelenggara dan bukan atas permintaan Anda. Jika Anda sudah melakukan transfer, hubungi penyelenggara.",
    ],
    [
      "the title of a fee change",
      feeChange.scheduledTitle("BESOK"),
      "Biaya layanan Lombakita berubah mulai BESOK",
    ],
    [
      "the affected competitions",
      feeChange.affectedCompetitions(["A", "B"]),
      "Lomba yang terdampak: A, B.",
    ],
    [
      "the line to approve",
      feeChange.approveLinkLine("Robot", "URL"),
      "Buka lomba Robot untuk menyetujui: URL",
    ],
    [
      "the title of a canceled change",
      feeChange.canceledTitle,
      "Perubahan biaya layanan Lombakita dibatalkan",
    ],
    ["the line of the fee that stays", feeChange.feeStays("2%"), "Biaya tetap 2%."],
    [
      "the line to the institution",
      feeChange.institutionPageLine("URL"),
      "Buka halaman lembaga di URL.",
    ],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});

describe("the notice of a payer who may not send a new proof", () => {
  it.each([
    [
      "id",
      {
        title: "Peserta tidak dapat mengirim bukti pembayaran baru untuk Robot",
        rejection: "Penyelenggara menolak bukti transfer Sari dan tidak mengizinkan bukti baru.",
        chanceBefore: "Hanya tim Lombakita yang dapat memberi kesempatan lagi, sebelum WAKTU.",
        chanceDuringCheck:
          "Hanya tim Lombakita yang dapat memberi kesempatan lagi. Selama lomba dibekukan, batas waktu tidak berjalan.",
        inboxCheckLine: "Periksa di halaman Pembayaran tertahan.",
        emailCheckLine: "Periksa di halaman Pembayaran tertahan: URL",
      },
    ],
    [
      "en",
      {
        title: "A participant cannot send a new proof of payment for Robot",
        rejection: "The organizer rejected Sari's proof of transfer and does not allow a new one.",
        chanceBefore: "Only Lombakita staff can give another chance, before WAKTU.",
        chanceDuringCheck:
          "Only Lombakita staff can give another chance. While the competition is frozen, the deadline does not run.",
        inboxCheckLine: "Check it on the Payments on hold page.",
        emailCheckLine: "Check it on the Payments on hold page: URL",
      },
    ],
  ] as const)("keeps the words in %s", (language, expected) => {
    const words = PAYMENT_NOTICE_WORDS[language].payerBarred;

    expect({
      title: words.title("Robot"),
      rejection: words.rejection("Sari"),
      chanceBefore: words.chanceBefore("WAKTU"),
      chanceDuringCheck: words.chanceDuringCheck,
      inboxCheckLine: words.inboxCheckLine,
      emailCheckLine: words.emailCheckLine("URL"),
    }).toEqual(expected);
  });
});
