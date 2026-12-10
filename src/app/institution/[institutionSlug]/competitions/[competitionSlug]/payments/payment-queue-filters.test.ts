import { describe, expect, it } from "vitest";
import {
  PAYMENT_QUEUE_PAGE_SIZE,
  filterPaymentProofs,
  pageOfPaymentProofs,
  paymentQueueHref,
  readPaymentQueueFilters,
} from "./payment-queue-filters";

const proof = (payerName: string, status: "pending_review" | "verified" | "rejected") => ({
  payerName,
  status,
});

describe("the payment queue filters", () => {
  it("reads the address and falls back on an unknown status or page", () => {
    expect(readPaymentQueueFilters({ q: "  bela ", status: "verified", page: "2" })).toEqual({
      q: "bela",
      status: "verified",
      page: 2,
    });
    expect(readPaymentQueueFilters({ status: "paid", page: "-3" })).toEqual({
      q: "",
      status: null,
      page: 1,
    });
  });

  it("keeps the proofs whose payer name holds the text, case ignored, with the chosen status", () => {
    const proofs = [
      proof("Bela Rahma", "pending_review"),
      proof("Andi Saputra", "rejected"),
      proof("Isabela", "verified"),
    ];

    expect(filterPaymentProofs(proofs, { q: "BELA", status: null, page: 1 })).toEqual([
      proofs[0],
      proofs[2],
    ]);
    expect(filterPaymentProofs(proofs, { q: "bela", status: "verified", page: 1 })).toEqual([
      proofs[2],
    ]);
  });

  it("cuts a page and shows the last page for a page past the end", () => {
    const proofs = Array.from({ length: PAYMENT_QUEUE_PAGE_SIZE + 3 }, (_, i) => i);

    expect(pageOfPaymentProofs(proofs, 2)).toEqual({
      items: [20, 21, 22],
      page: 2,
      totalPages: 2,
    });
    expect(pageOfPaymentProofs(proofs, 9).page).toBe(2);
    expect(pageOfPaymentProofs([], 1)).toEqual({ items: [], page: 1, totalPages: 1 });
  });

  it("writes the address with the cabang and only the filters in use", () => {
    expect(paymentQueueHref("/p", null, { q: "", status: null, page: 1 })).toBe("/p");
    expect(paymentQueueHref("/p", "cat_1", { q: "bela", status: "rejected", page: 3 })).toBe(
      "/p?cabang=cat_1&q=bela&status=rejected&page=3",
    );
  });
});
