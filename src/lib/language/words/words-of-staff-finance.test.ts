import { describe, expect, it } from "vitest";
import { FEE_RULE_WORDS } from "./fee-rule-words";
import { PAYMENT_DISPUTE_WORDS } from "./payment-dispute-words";
import { PAYMENT_HOLD_WORDS } from "./payment-hold-words";

describe("the Indonesian side", () => {
  it("of the payment disputes", () => {
    const words = PAYMENT_DISPUTE_WORDS.id;

    expect(words.list.title).toBe("Sengketa pembayaran");
    expect(words.proofCount(3)).toBe("3 bukti transfer");
    expect(words.detail.ledgerStatusLabel).toBe("Status pencatatan");
    expect(words.detail.attempt(2)).toBe("Percobaan ke-2");
    expect(words.detail.recordedReason("buram")).toBe("Alasan tercatat: buram");
    expect(words.proofFile.viewButton).toBe("Lihat bukti transfer");
    expect(words.proofStatuses.voided).toBe("Dibatalkan platform");
  });

  it("of the payments on hold", () => {
    const words = PAYMENT_HOLD_WORDS.id;

    expect(words.page.barredCount(2)).toBe("2 peserta terhalang");
    expect(words.page.matchLine(1, 2, "rina")).toBe(
      "1 lomba tertahan dan 2 peserta terhalang untuk “rina”",
    );
    expect(words.search.placeholder).toBe("Lomba, institusi, atau nama peserta");
    expect(words.lists.closeGroupName("Robotik")).toBe("Tutup Robotik");
    expect(words.voiding.title).toBe("Batalkan bukti transfer?");
    expect(words.voiding.voided).toBe("Bukti transfer dibatalkan.");
  });

  it("of the fee rules", () => {
    const words = FEE_RULE_WORDS.id;

    expect(words.page.title).toBe("Aturan biaya platform");
    expect(words.form.rateHelp("2,5%")).toBe("100 basis poin = 1%. Saat ini 2,5%.");
    expect(words.form.preview("IDR 100.000", "IDR 2.500", "IDR 97.500")).toBe(
      "Pada penjualan IDR 100.000: platform menerima IDR 2.500, institusi menerima IDR 97.500.",
    );
    expect(words.form.earliestStartLead).toBe("Paling cepat");
    expect(words.cancel.title).toBe("Batalkan aturan terjadwal?");
    expect(words.tables.consentCount(2, 5)).toBe("2 dari 5 institusi menyetujui");
    expect(words.tables.matchLine(1, 2)).toBe("1 aturan aktif dan 2 aturan tersimpan cocok");
  });
});
