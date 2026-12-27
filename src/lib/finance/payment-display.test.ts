import { describe, expect, it } from "vitest";
import {
  PAYMENT_STATUS_TONES,
  derivePaymentDisplayStatus,
  formatCurrencyCode,
  formatRupiah,
  paymentStatusLabelsOf,
  type PaymentDisplayStatus,
} from "@/lib/finance/payment-display";
import { PAYMENT_DISPUTE_WORDS } from "@/lib/language/words/payment-dispute-words";

const PAYMENT_LEDGER_STATUS_LABELS = PAYMENT_DISPUTE_WORDS.id.ledgerStatuses;

const withProof = (
  status: "pending_review" | "verified" | "rejected" | "voided",
  resubmissionAllowed = true,
) => ({ status: "pending" as const, proof: { status, resubmissionAllowed } });

describe("derivePaymentDisplayStatus", () => {
  it("says nothing has been sent when there is no proof", () => {
    expect(derivePaymentDisplayStatus({ status: "pending", proof: null })).toBe(
      "awaiting_transfer",
    );
  });

  it("separates a rejection the organiser left open from one they barred", () => {
    // The whole reason this function exists. Both are ledger-`pending` and both have a `rejected`
    // proof, but one is a candidate who can act and one is a candidate who cannot, and telling
    // the second to "unggah bukti yang baru" would send them somewhere the server refuses.
    expect(derivePaymentDisplayStatus(withProof("rejected", true))).toBe("rejected_resubmittable");
    expect(derivePaymentDisplayStatus(withProof("rejected", false))).toBe("rejected_final");
  });

  it("reads a void as nothing sent, which is what a void leaves behind", () => {
    // A void closes an attempt without ruling on the money and the payer may always refile after
    // one, so the honest description of the resulting state is the same as never having sent.
    expect(derivePaymentDisplayStatus(withProof("voided", false))).toBe("awaiting_transfer");
  });

  it("LETS THE LEDGER WIN over the proof row wherever they disagree", () => {
    // The proof is a claim about the money; the ledger is the record of it. A verified proof
    // against a refunded payment is refunded, and reporting it as paid would tell a candidate
    // they are enrolled in something they have been refunded out of.
    const verifiedProof = { status: "verified" as const, resubmissionAllowed: true };

    expect(derivePaymentDisplayStatus({ status: "refunded", proof: verifiedProof })).toBe(
      "refunded",
    );
    expect(derivePaymentDisplayStatus({ status: "expired", proof: verifiedProof })).toBe("expired");
    expect(derivePaymentDisplayStatus({ status: "succeeded", proof: verifiedProof })).toBe("paid");
  });

  it("reports a verified proof whose ledger has not caught up as awaiting review, not paid", () => {
    // The honest weaker claim during a transient. Saying "Lunas" here would be the platform
    // asserting money arrived on the strength of a row the ledger has not confirmed.
    expect(derivePaymentDisplayStatus(withProof("verified"))).toBe("awaiting_review");
  });

  it("names and tones every display status, so no state can render blank", () => {
    const all: PaymentDisplayStatus[] = [
      "awaiting_transfer",
      "awaiting_review",
      "rejected_resubmittable",
      "rejected_final",
      "paid",
      "expired",
      "refunded",
    ];

    for (const status of all) {
      expect(paymentStatusLabelsOf("id")[status], `${status} has no label`).toBeTruthy();
      expect(PAYMENT_STATUS_TONES[status], `${status} has no tone`).toBeTruthy();
    }
  });
});

describe("the status names in English", () => {
  it("names every display status", () => {
    expect(paymentStatusLabelsOf("en")).toEqual({
      awaiting_transfer: "Waiting for payment",
      awaiting_review: "Waiting for verification",
      rejected_resubmittable: "New proof needed",
      rejected_final: "Rejected",
      paid: "Paid",
      expired: "Expired",
      refunded: "Refunded",
    });
  });
});

describe("formatRupiah", () => {
  it("renders whole rupiah with the separator Indonesian banking apps use", () => {
    // Pinned because the candidate RETYPES this number into a banking app. `Intl` defaults to two
    // fraction digits, which would render Rp150.000,00, a figure that does not exist in IDR and
    // that a payer could reasonably enter as 15000000.
    expect(formatRupiah(150_000, "IDR")).toBe("Rp 150.000");
  });

  it("separates the symbol with a NON-BREAKING space", () => {
    // Not cosmetic: a normal space lets the amount wrap away from its currency symbol at narrow
    // widths, leaving a bare "150.000" on its own line on the surface where the figure matters
    // most. Asserted explicitly because the two spaces are indistinguishable by eye in a diff.
    expect(formatRupiah(150_000, "IDR")).toContain(" ");
    expect(formatRupiah(150_000, "IDR")).not.toContain("Rp 150");
  });

  it("does not round a figure into a different amount", () => {
    expect(formatRupiah(1_250_500, "IDR")).toBe("Rp 1.250.500");
    expect(formatRupiah(0, "IDR")).toBe("Rp 0");
  });
});

// MANUAL-D50: the finance console names the LEDGER's state, and names it in Indonesian.
//
// This is a second map rather than a reuse of paymentStatusLabelsOf, because the two answer
// different questions: that one answers "what do I have to do next", which is a payer's question,
// and reads `pending` as "Menunggu pembayaran". A finance_ops reader looking at the same row is
// asking what the money did.
describe("PAYMENT_LEDGER_STATUS_LABELS", () => {
  it("labels every ledger state an operator can be shown", () => {
    expect(PAYMENT_LEDGER_STATUS_LABELS).toEqual({
      pending: "Menunggu",
      succeeded: "Berhasil",
      failed: "Gagal",
      expired: "Kedaluwarsa",
      refunded: "Dikembalikan",
    });
  });

  it("agrees with the payer-facing map wherever the two names mean the same thing", () => {
    // `expired` and `refunded` are the same fact to either reader. If these ever diverge, one of the
    // two surfaces is telling its reader something the other denies.
    expect(PAYMENT_LEDGER_STATUS_LABELS.expired).toBe(paymentStatusLabelsOf("id").expired);
    expect(PAYMENT_LEDGER_STATUS_LABELS.refunded).toBe(paymentStatusLabelsOf("id").refunded);
  });

  it("leaves no label empty, so nothing renders as a blank cell", () => {
    for (const [key, label] of Object.entries(PAYMENT_LEDGER_STATUS_LABELS)) {
      expect(label.trim(), key).not.toBe("");
    }
  });
});

describe("formatCurrencyCode", () => {
  it("writes the currency code where formatRupiah writes Rp", () => {
    expect(formatCurrencyCode(150_000, "IDR")).toBe("IDR\u00a0150.000");
    expect(formatRupiah(150_000, "IDR")).toBe("Rp\u00a0150.000");
  });

  it("keeps the code and the amount together with a non-breaking space", () => {
    expect(formatCurrencyCode(150_000, "IDR")).toContain("\u00a0");
  });
});

describe("money in English", () => {
  it("writes rupiah with commas", () => {
    const english = formatRupiah(150_000, "IDR", "en");

    expect(english).toBe(formatRupiah(150_000, "IDR").replace(".", ","));
    expect(english).toContain("Rp");
    expect(english).toContain("150,000");
  });

  it("writes the code form with commas", () => {
    expect(formatCurrencyCode(150_000, "IDR", "en")).toBe(
      formatCurrencyCode(150_000, "IDR").replace(".", ","),
    );
  });

  it("writes Indonesian without a language", () => {
    expect(formatRupiah(150_000, "IDR")).toBe(formatRupiah(150_000, "IDR", "id"));
    expect(formatCurrencyCode(150_000, "IDR")).toBe(formatCurrencyCode(150_000, "IDR", "id"));
  });
});
