import { describe, expect, it } from "vitest";
import { PAYMENT_DETAILS_WORDS } from "./payment-details-words";
import { PROOF_CHECK_WORDS } from "./proof-check-words";
import { SERVICE_FEE_WORDS } from "./service-fee-words";

describe("the Indonesian side", () => {
  it("of the payment details and the readiness panel", () => {
    const words = PAYMENT_DETAILS_WORDS.id;

    expect(words.checkNumberLead).toBe("Periksa nomor rekening sebelum menyimpan.");
    expect(words.accountNumberLabel).toBe("Nomor rekening");
    expect(words.qrisHelp("5.0 MB")).toBe(
      "PNG, JPG, atau WEBP, maks 5.0 MB. Unggah gambar utuh, karena QRIS yang terpotong tidak dapat dipindai.",
    );
    expect(words.qrisTooLarge("6.0 MB", "5.0 MB")).toBe(
      "Berkas terlalu besar (6.0 MB). Maksimal 5.0 MB.",
    );
    expect(words.readiness.blockedLead).toBe("Pendaftaran berbayar belum dapat diaktifkan.");
    expect(words.readiness.staffPaymentDetails).toBe(
      "Pemilik institusi mengisi informasi pembayaran di Pengaturan.",
    );
  });

  it("of the service fees and their approvals", () => {
    const words = SERVICE_FEE_WORDS.id;

    expect(words.statement.title).toBe("Biaya layanan tercatat");
    expect(words.statement.registrationFeeColumn).toBe("Biaya pendaftaran");
    expect(words.statement.notBilledYet).toBe("Belum ditagihkan");
    expect(words.banner.approveButton).toBe("Setujui biaya baru");
    expect(words.publish.periodName(2)).toBe("Gelombang 2");
    expect(words.publish.consentRequired).toBe(
      "Setujui rincian biaya layanan Lombakita sebelum menerbitkan lomba berbayar.",
    );
    expect(words.rateLine.minimum("Rp 5.000")).toBe(", minimal Rp 5.000");
  });

  it("of the check of a proof of transfer", () => {
    const words = PROOF_CHECK_WORDS.id;

    expect(words.title).toBe("Verifikasi pembayaran");
    expect(words.awaitingTail(1)).toBe(" bukti transfer menunggu keputusan Anda.");
    expect(words.statuses.pending_review).toBe("Perlu ditinjau");
    expect(words.verifyStatement("Rp 150.000", "Bela")).toBe(
      "Anda menyatakan telah menerima Rp 150.000 dari Bela. Pastikan dana sudah terlihat pada mutasi rekening institusi Anda sebelum memverifikasi. Setelah diverifikasi, koreksi hanya dapat dilakukan oleh tim Lombakita.",
    );
    expect(words.rejected).toBe("Bukti transfer ditolak.");
    expect(words.priorAttempts(2)).toBe("2 bukti sebelumnya sudah ditinjau untuk pembayaran ini.");
    expect(words.mayNotResend).toBe(" Peserta tidak dapat mengirim ulang.");
  });
});
