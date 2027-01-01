import { describe, expect, it } from "vitest";
import { SENDABLE_PAYMENT_PROOF_MAX_AGE_MS } from "@/server/finance/payment-proof-age";
import { CANDIDATE_PAYMENT_WORDS } from "./candidate-payment-words";

const payment = CANDIDATE_PAYMENT_WORDS.id;

describe("the Indonesian side", () => {
  it.each([
    ["the card title", payment.cardTitle, "Pembayaran"],
    ["the waiting status", payment.statuses.awaiting_transfer, "Menunggu pembayaran"],
    ["the review status", payment.statuses.awaiting_review, "Menunggu verifikasi"],
    ["the new proof status", payment.statuses.rejected_resubmittable, "Perlu bukti baru"],
    ["the rejected status", payment.statuses.rejected_final, "Ditolak"],
    ["the paid status", payment.statuses.paid, "Lunas"],
    ["the expired status", payment.statuses.expired, "Kedaluwarsa"],
    ["the refunded status", payment.statuses.refunded, "Dikembalikan"],
    ["the reason of a rejection", payment.rejectionReason("Buram."), "Alasan: Buram."],
    ["the rise of the price", payment.nextPriceBeforeDate("Rp 1"), "Naik jadi Rp 1 pada"],
    ["the days left", payment.timeLeft.days(2), "2 hari lagi"],
    ["the last minute", payment.timeLeft.underAMinute, "kurang dari semenit lagi"],
    ["the formats and the limit", payment.formatsAndSizeLimit("PDF"), "PDF (maks. 10 MB)."],
    ["the file picker", payment.chooseFile, "Unggah"],
    ["the send button", payment.send, "Kirim"],
    [
      "the sender of a team",
      payment.teamProofSentBy("Budi"),
      "Bukti transfer sudah dikirim oleh Budi.",
    ],
    [
      "the transfer on hold",
      payment.transferOnHold,
      "Disarankan untuk tidak transfer terlebih dahulu. Lomba ini sedang diperiksa staf Lombakita. Kami akan memberi tahu Anda setelah pemeriksaan selesai.",
    ],
    ["the empty file", payment.emptyFile, "Berkas kosong. Pilih berkas lain."],
    ["the file over the limit", payment.fileTooLarge("10 MB"), "Ukuran berkas melebihi 10 MB."],
  ])("keeps %s", (_name, actualText, expectedText) => {
    expect(actualText).toBe(expectedText);
  });
});

describe("the English side", () => {
  it("keeps the transfer on hold", () => {
    expect(CANDIDATE_PAYMENT_WORDS.en.transferOnHold).toBe(
      "We recommend that you do not transfer yet. Lombakita staff are checking this competition. We will let you know when the check is finished.",
    );
  });
});

describe("the refusal of a proof that was uploaded too long ago", () => {
  const days = SENDABLE_PAYMENT_PROOF_MAX_AGE_MS / (24 * 60 * 60 * 1000);

  it.each([
    ["id", `lebih dari ${days} hari yang lalu`],
    ["en", `more than ${days} days ago`],
  ] as const)("names the age the send accepts in %s", (language, ageWords) => {
    const refusals = CANDIDATE_PAYMENT_WORDS[language].recordRefusals;

    expect(refusals.manual_proof_file_too_old).toContain(ageWords);
  });
});
