import { describe, expect, it } from "vitest";
import { describeFeeTerms } from "@/lib/finance/fee-display";
import { formatRupiah } from "@/lib/finance/payment-display";

describe("describeFeeTerms", () => {
  it("describes a rule's terms in one line", () => {
    expect(
      describeFeeTerms(
        {
          basisPoints: 0,
          flatAmount: 0,
          minimumFeeAmount: null,
          maximumFeeAmount: null,
          currency: "IDR",
        },
        "id",
      ),
    ).toBe("0%");

    expect(
      describeFeeTerms(
        {
          basisPoints: 250,
          flatAmount: 1000,
          minimumFeeAmount: 5000,
          maximumFeeAmount: 50000,
          currency: "IDR",
        },
        "id",
      ),
    ).toBe(
      "2,5% + " +
        formatRupiah(1000, "IDR") +
        ", minimal " +
        formatRupiah(5000, "IDR") +
        ", maksimal " +
        formatRupiah(50000, "IDR"),
    );
  });
});
